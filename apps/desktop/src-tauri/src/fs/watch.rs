use crate::fs::{is_ignored_dir_component, path_to_forward_slash, FsError};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub const DEBOUNCE_MS: u64 = 300;

enum WatchSignal {
    Paths(Vec<String>),
    Stop,
}

fn strip_windows_verbatim(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

fn extract_relative_path(
    canonical_root: &Path,
    plain_root: &Path,
    event_path: &Path,
) -> Option<String> {
    let rel = event_path
        .strip_prefix(canonical_root)
        .ok()
        .map(Path::to_path_buf)
        .or_else(|| {
            event_path
                .strip_prefix(plain_root)
                .ok()
                .map(Path::to_path_buf)
        })
        .or_else(|| {
            let plain_event = strip_windows_verbatim(event_path);
            plain_event
                .strip_prefix(plain_root)
                .ok()
                .map(Path::to_path_buf)
        })?;

    for component in rel.components() {
        if let Component::Normal(part) = component {
            if part.to_str().is_some_and(is_ignored_dir_component) {
                return None;
            }
        }
    }

    let normalized = path_to_forward_slash(&rel);
    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

pub struct ProjectWatcher {
    watcher: Option<RecommendedWatcher>,
    tx: Option<Sender<WatchSignal>>,
    worker: Option<JoinHandle<()>>,
}

impl ProjectWatcher {
    pub fn start(
        root: &Path,
        on_batch: Arc<dyn Fn(Vec<String>) + Send + Sync>,
    ) -> Result<Self, FsError> {
        Self::start_with_debounce(root, Duration::from_millis(DEBOUNCE_MS), on_batch)
    }

    pub fn start_with_debounce(
        root: &Path,
        debounce: Duration,
        on_batch: Arc<dyn Fn(Vec<String>) + Send + Sync>,
    ) -> Result<Self, FsError> {
        let canonical_root = std::fs::canonicalize(root)
            .map_err(|_| FsError::InvalidRoot(root.display().to_string()))?;
        if !canonical_root.is_dir() {
            return Err(FsError::InvalidRoot(root.display().to_string()));
        }
        let plain_root = strip_windows_verbatim(&canonical_root);

        let (tx, rx) = mpsc::channel::<WatchSignal>();

        let worker = thread::Builder::new()
            .name("fs-watch-debounce".to_string())
            .spawn(move || {
                let mut pending = BTreeSet::new();
                let mut deadline: Option<Instant> = None;

                loop {
                    if let Some(dl) = deadline {
                        let remaining = dl.saturating_duration_since(Instant::now());
                        match rx.recv_timeout(remaining) {
                            Ok(WatchSignal::Paths(paths)) => {
                                if !paths.is_empty() {
                                    pending.extend(paths);
                                    deadline = Some(Instant::now() + debounce);
                                }
                            }
                            Ok(WatchSignal::Stop) | Err(RecvTimeoutError::Disconnected) => {
                                break;
                            }
                            Err(RecvTimeoutError::Timeout) => {
                                deadline = None;
                                if !pending.is_empty() {
                                    let batch: Vec<String> =
                                        std::mem::take(&mut pending).into_iter().collect();
                                    on_batch(batch);
                                }
                            }
                        }
                    } else {
                        match rx.recv() {
                            Ok(WatchSignal::Paths(paths)) => {
                                if !paths.is_empty() {
                                    pending.extend(paths);
                                    deadline = Some(Instant::now() + debounce);
                                }
                            }
                            Ok(WatchSignal::Stop) | Err(_) => {
                                break;
                            }
                        }
                    }
                }
            })
            .map_err(|err| FsError::Watch(err.to_string()))?;

        let callback_tx = tx.clone();
        let root_for_cb = canonical_root.clone();
        let plain_for_cb = plain_root.clone();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            let Ok(event) = res else {
                return;
            };
            let rel_paths: Vec<String> = event
                .paths
                .iter()
                .filter_map(|p| extract_relative_path(&root_for_cb, &plain_for_cb, p))
                .collect();
            if !rel_paths.is_empty() {
                let _ = callback_tx.send(WatchSignal::Paths(rel_paths));
            }
        })
        .map_err(|err| FsError::Watch(err.to_string()))?;

        if let Err(err) = watcher.watch(&canonical_root, RecursiveMode::Recursive) {
            let _ = tx.send(WatchSignal::Stop);
            let _ = worker.join();
            return Err(FsError::Watch(err.to_string()));
        }

        Ok(Self {
            watcher: Some(watcher),
            tx: Some(tx),
            worker: Some(worker),
        })
    }

    pub fn stop(mut self) {
        self.shutdown();
    }

    fn shutdown(&mut self) {
        // Drop OS watcher first so no further callbacks fire.
        self.watcher.take();
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(WatchSignal::Stop);
        }
        if let Some(worker) = self.worker.take() {
            // The last watcher-state reference can be held by the callback during teardown.
            if worker.thread().id() != thread::current().id() {
                let _ = worker.join();
            }
        }
    }
}

impl Drop for ProjectWatcher {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::Mutex;
    use std::thread;
    use tempfile::TempDir;

    #[test]
    fn debounce_coalesces_rapid_writes_within_300ms() {
        let dir = TempDir::new().expect("tempdir");
        let batches: Arc<Mutex<Vec<Vec<String>>>> = Arc::new(Mutex::new(Vec::new()));
        let batches_clone = Arc::clone(&batches);

        let watcher = ProjectWatcher::start(
            dir.path(),
            Arc::new(move |paths| {
                batches_clone.lock().unwrap().push(paths);
            }),
        )
        .expect("start watcher");

        // Perform a rapid burst of writes well within the 300ms debounce window.
        for i in 0..5 {
            fs::write(dir.path().join("alpha.txt"), format!("v{i}")).unwrap();
            fs::write(dir.path().join("beta.txt"), format!("v{i}")).unwrap();
            thread::sleep(Duration::from_millis(15));
        }

        // Wait past debounce window for coalesced flush.
        thread::sleep(Duration::from_millis(650));
        watcher.stop();

        let recorded = batches.lock().unwrap();
        assert!(
            !recorded.is_empty(),
            "expected at least one debounced batch"
        );
        assert!(
            recorded.len() <= 2,
            "expected rapid writes to coalesce into 1 (at most 2) batches, got {}: {:?}",
            recorded.len(),
            *recorded
        );
        let flattened: Vec<&str> = recorded
            .iter()
            .flat_map(|b| b.iter().map(String::as_str))
            .collect();
        assert!(flattened.contains(&"alpha.txt"), "batches: {recorded:?}");
        assert!(flattened.contains(&"beta.txt"), "batches: {recorded:?}");
    }

    #[test]
    fn filters_git_and_node_modules_events() {
        let dir = TempDir::new().expect("tempdir");
        fs::create_dir_all(dir.path().join(".git")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules/pkg")).unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();

        let batches: Arc<Mutex<Vec<Vec<String>>>> = Arc::new(Mutex::new(Vec::new()));
        let batches_clone = Arc::clone(&batches);

        let watcher = ProjectWatcher::start(
            dir.path(),
            Arc::new(move |paths| {
                batches_clone.lock().unwrap().push(paths);
            }),
        )
        .expect("start watcher");

        fs::write(dir.path().join(".git/index"), "ignored").unwrap();
        fs::write(dir.path().join("node_modules/pkg/a.js"), "ignored").unwrap();
        fs::write(dir.path().join("src/kept.rs"), "pub fn ok() {}").unwrap();

        thread::sleep(Duration::from_millis(650));
        watcher.stop();

        let recorded = batches.lock().unwrap();
        let flattened: Vec<&str> = recorded
            .iter()
            .flat_map(|b| b.iter().map(String::as_str))
            .collect();
        assert!(flattened.contains(&"src/kept.rs"), "batches: {recorded:?}");
        assert!(
            !flattened
                .iter()
                .any(|p| p.starts_with(".git") || p.starts_with("node_modules")),
            "ignored paths leaked into batches: {recorded:?}"
        );
    }

    #[test]
    fn stops_cleanly_on_stop_without_emitting_afterward() {
        let dir = TempDir::new().expect("tempdir");
        let batches: Arc<Mutex<Vec<Vec<String>>>> = Arc::new(Mutex::new(Vec::new()));
        let batches_clone = Arc::clone(&batches);

        let watcher = ProjectWatcher::start(
            dir.path(),
            Arc::new(move |paths| {
                batches_clone.lock().unwrap().push(paths);
            }),
        )
        .expect("start watcher");

        watcher.stop();

        fs::write(dir.path().join("after_stop.txt"), "should not emit").unwrap();
        thread::sleep(Duration::from_millis(450));

        assert!(
            batches.lock().unwrap().is_empty(),
            "expected no events after watcher stopped"
        );
    }
}
