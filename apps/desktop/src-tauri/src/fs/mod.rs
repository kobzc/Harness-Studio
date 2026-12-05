pub mod index;
pub mod read;
pub mod search;
pub mod watch;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use thiserror::Error;

pub use index::{build_file_index, FileIndex};
pub use read::{read_scoped_file, DEFAULT_MAX_READ_BYTES, MAX_READ_BYTES_CEILING};
pub use search::{search_files, DEFAULT_SEARCH_LIMIT};
pub use watch::{ProjectWatcher, DEBOUNCE_MS};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub score: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadFileResult {
    pub path: String,
    pub content: Option<String>,
    pub binary: bool,
    pub truncated: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangeEvent {
    pub root_path: String,
    pub changed_paths: Vec<String>,
}

#[derive(Debug, Error)]
pub enum FsError {
    #[error("path escapes project root: {0}")]
    PathEscapes(String),
    #[error("path not found: {0}")]
    NotFound(String),
    #[error("path is a directory, not a file: {0}")]
    IsDirectory(String),
    #[error("invalid root directory: {0}")]
    InvalidRoot(String),
    #[error("filesystem watcher error: {0}")]
    Watch(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

struct ActiveWatcher {
    _root: PathBuf,
    _watcher: ProjectWatcher,
}

#[derive(Default)]
struct WatcherSlot {
    watcher: Option<ActiveWatcher>,
    generation: u64,
    shut_down: bool,
}

#[derive(Clone, Default)]
pub struct FsState {
    indexes: Arc<Mutex<HashMap<PathBuf, Arc<FileIndex>>>>,
    watcher_slot: Arc<Mutex<WatcherSlot>>,
}

impl FsState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get_or_build_index(&self, root: &Path) -> Result<Arc<FileIndex>, FsError> {
        let canonical = std::fs::canonicalize(root)
            .map_err(|_| FsError::InvalidRoot(root.display().to_string()))?;

        if let Ok(guard) = self.indexes.lock() {
            if let Some(existing) = guard.get(&canonical) {
                return Ok(Arc::clone(existing));
            }
        }

        let built = Arc::new(build_file_index(&canonical)?);
        if let Ok(mut guard) = self.indexes.lock() {
            guard.insert(canonical, Arc::clone(&built));
        }
        Ok(built)
    }

    pub fn refresh_index(&self, root: &Path) -> Result<Arc<FileIndex>, FsError> {
        let canonical = std::fs::canonicalize(root)
            .map_err(|_| FsError::InvalidRoot(root.display().to_string()))?;
        let built = Arc::new(build_file_index(&canonical)?);
        if let Ok(mut guard) = self.indexes.lock() {
            guard.insert(canonical, Arc::clone(&built));
        }
        Ok(built)
    }

    pub fn watch_project(
        &self,
        root: &Path,
        on_change: Arc<dyn Fn(FsChangeEvent) + Send + Sync>,
    ) -> Result<(), FsError> {
        let canonical = std::fs::canonicalize(root)
            .map_err(|_| FsError::InvalidRoot(root.display().to_string()))?;
        if !canonical.is_dir() {
            return Err(FsError::InvalidRoot(root.display().to_string()));
        }

        // Claim a new watcher generation and detach any previous watcher under the lock,
        // then drop the previous watcher outside the lock to prevent lock-order deadlocks.
        let (my_gen, previous) = {
            let mut slot = self
                .watcher_slot
                .lock()
                .map_err(|_| FsError::Watch("watcher state lock poisoned".to_string()))?;
            if slot.shut_down {
                return Ok(());
            }
            slot.generation = slot.generation.wrapping_add(1);
            let generation = slot.generation;
            let previous = slot.watcher.take();
            (generation, previous)
        };
        drop(previous);

        // Build and cache a fresh index immediately.
        let fresh_index = Arc::new(build_file_index(&canonical)?);
        if let Ok(mut guard) = self.indexes.lock() {
            guard.insert(canonical.clone(), fresh_index);
        }

        let indexes_for_cb = Arc::clone(&self.indexes);
        let root_for_cb = canonical.clone();
        let display_root = root.to_string_lossy().into_owned();

        let watcher = ProjectWatcher::start(
            &canonical,
            Arc::new(move |changed_paths| {
                if let Ok(updated) = build_file_index(&root_for_cb) {
                    if let Ok(mut guard) = indexes_for_cb.lock() {
                        guard.insert(root_for_cb.clone(), Arc::new(updated));
                    }
                }
                on_change(FsChangeEvent {
                    root_path: display_root.clone(),
                    changed_paths,
                });
            }),
        )?;

        // Install the newly created watcher only if no newer `watch_project` or `shutdown`
        // superseded `my_gen`. Drop any stale or displaced watcher outside the lock.
        let candidate = ActiveWatcher {
            _root: canonical,
            _watcher: watcher,
        };
        let to_drop = {
            let mut slot = self
                .watcher_slot
                .lock()
                .map_err(|_| FsError::Watch("watcher state lock poisoned".to_string()))?;
            if !slot.shut_down && slot.generation == my_gen {
                slot.watcher.replace(candidate)
            } else {
                Some(candidate)
            }
        };
        drop(to_drop);

        Ok(())
    }

    pub fn shutdown(&self) {
        let previous = {
            if let Ok(mut slot) = self.watcher_slot.lock() {
                slot.shut_down = true;
                slot.generation = slot.generation.wrapping_add(1);
                slot.watcher.take()
            } else {
                None
            }
        };
        drop(previous);
    }

    #[cfg(test)]
    fn has_active_watcher(&self) -> bool {
        self.watcher_slot
            .lock()
            .map(|slot| slot.watcher.is_some())
            .unwrap_or(false)
    }
}

pub(crate) fn is_ignored_dir_component(name: &str) -> bool {
    matches!(name, ".git" | "node_modules" | "target")
}

pub(crate) fn path_to_forward_slash(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            std::path::Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::thread;
    use std::time::Duration;
    use tempfile::TempDir;

    #[test]
    fn fs_state_watches_refreshes_cached_index_and_shuts_down_cleanly() {
        let dir = TempDir::new().expect("tempdir");
        fs::write(dir.path().join("initial.md"), "# Initial\n").unwrap();

        let state = FsState::new();
        let events: Arc<Mutex<Vec<FsChangeEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_clone = Arc::clone(&events);

        state
            .watch_project(
                dir.path(),
                Arc::new(move |evt| {
                    events_clone.lock().unwrap().push(evt);
                }),
            )
            .expect("watch project");

        let initial_index = state.get_or_build_index(dir.path()).expect("cached index");
        assert!(initial_index.files().any(|f| f.path == "initial.md"));

        fs::write(dir.path().join("added.md"), "# Added\n").unwrap();
        thread::sleep(Duration::from_millis(650));

        let updated_index = state
            .get_or_build_index(dir.path())
            .expect("refreshed index");
        assert!(updated_index.files().any(|f| f.path == "added.md"));

        let recorded = events.lock().unwrap();
        assert!(!recorded.is_empty());
        assert!(recorded
            .iter()
            .any(|evt| evt.changed_paths.iter().any(|p| p == "added.md")));
        drop(recorded);

        state.shutdown();
    }

    #[test]
    fn fs_state_switching_project_stops_previous_watcher() {
        let dir_a = TempDir::new().expect("tempdir a");
        let dir_b = TempDir::new().expect("tempdir b");

        let state = FsState::new();
        let events_a: Arc<Mutex<Vec<FsChangeEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_a_cb = Arc::clone(&events_a);
        let events_b: Arc<Mutex<Vec<FsChangeEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_b_cb = Arc::clone(&events_b);

        state
            .watch_project(
                dir_a.path(),
                Arc::new(move |evt| events_a_cb.lock().unwrap().push(evt)),
            )
            .expect("watch project A");

        state
            .watch_project(
                dir_b.path(),
                Arc::new(move |evt| events_b_cb.lock().unwrap().push(evt)),
            )
            .expect("watch project B");

        fs::write(dir_a.path().join("ignored_a.txt"), "a").unwrap();
        fs::write(dir_b.path().join("seen_b.txt"), "b").unwrap();
        thread::sleep(Duration::from_millis(650));

        state.shutdown();

        assert!(
            events_a.lock().unwrap().is_empty(),
            "old project watcher should have stopped on switch"
        );
        assert!(
            events_b
                .lock()
                .unwrap()
                .iter()
                .any(|e| e.changed_paths.iter().any(|p| p == "seen_b.txt")),
            "new project watcher should emit changes"
        );
    }

    #[test]
    fn fs_state_watch_after_shutdown_does_not_install_or_emit_watcher() {
        let dir = TempDir::new().expect("tempdir");
        let state = FsState::new();
        state.shutdown();

        let events: Arc<Mutex<Vec<FsChangeEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_cb = Arc::clone(&events);

        state
            .watch_project(
                dir.path(),
                Arc::new(move |evt| events_cb.lock().unwrap().push(evt)),
            )
            .expect("watch_project after shutdown should return cleanly");

        assert!(
            !state.has_active_watcher(),
            "watch_project after shutdown must not install an active watcher"
        );

        fs::write(dir.path().join("post_shutdown.txt"), "nope").unwrap();
        thread::sleep(Duration::from_millis(450));

        assert!(
            events.lock().unwrap().is_empty(),
            "watch_project after shutdown must not install a live watcher"
        );
    }

    #[test]
    fn fs_state_concurrent_watch_switches_and_shutdown_do_not_deadlock_or_leak() {
        let dir_a = TempDir::new().expect("tempdir a");
        let dir_b = TempDir::new().expect("tempdir b");
        let state = FsState::new();

        let mut handles = Vec::new();
        for i in 0..6 {
            let state_clone = state.clone();
            let target = if i % 2 == 0 {
                dir_a.path().to_path_buf()
            } else {
                dir_b.path().to_path_buf()
            };
            handles.push(thread::spawn(move || {
                let _ = state_clone.watch_project(&target, Arc::new(|_| {}));
            }));
        }

        for h in handles {
            h.join().expect("watcher switch thread panicked");
        }

        state.shutdown();

        // After shutdown, no watcher should fire for writes in either directory.
        let post_events: Arc<Mutex<Vec<FsChangeEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let post_cb = Arc::clone(&post_events);
        let _ = state.watch_project(
            dir_a.path(),
            Arc::new(move |evt| post_cb.lock().unwrap().push(evt)),
        );
        fs::write(dir_a.path().join("after_all.txt"), "done").unwrap();
        thread::sleep(Duration::from_millis(450));
        assert!(post_events.lock().unwrap().is_empty());
    }
}
