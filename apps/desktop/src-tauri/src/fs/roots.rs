use crate::fs::FsError;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Cache of the canonical roots of the projects registered in the core (`projects.list`).
///
/// Every `fs_*` command checks its `rootPath` here, so the webview can never widen file access
/// beyond the registered projects: a miss refreshes the cache once, then fails `NotRegistered`.
#[derive(Default)]
pub struct RegisteredRoots {
    roots: Mutex<Option<Vec<PathBuf>>>,
}

impl RegisteredRoots {
    /// Returns the canonical form of `root` when it is (canonically) the root of a registered
    /// project. `fetch` lists the registered roots; it runs at most once, and only on a miss.
    pub async fn ensure<F, Fut>(&self, root: &Path, fetch: F) -> Result<PathBuf, FsError>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<Vec<String>, String>>,
    {
        let not_registered = || FsError::NotRegistered(root.display().to_string());
        // An unreadable root cannot canonically equal any registered root (and probing paths
        // outside the projects must not reveal whether they exist).
        let canonical = std::fs::canonicalize(root).map_err(|_| not_registered())?;
        if self.contains(&canonical) {
            return Ok(canonical);
        }

        let listed = fetch().await.map_err(|_| not_registered())?;
        let refreshed: Vec<PathBuf> = listed
            .iter()
            .filter_map(|path| std::fs::canonicalize(path).ok())
            .collect();
        if let Ok(mut guard) = self.roots.lock() {
            *guard = Some(refreshed);
        }

        if self.contains(&canonical) {
            Ok(canonical)
        } else {
            Err(not_registered())
        }
    }

    fn contains(&self, canonical: &Path) -> bool {
        self.roots
            .lock()
            .map(|guard| {
                guard
                    .as_ref()
                    .is_some_and(|roots| roots.iter().any(|root| same_path(root, canonical)))
            })
            .unwrap_or(false)
    }
}

/// Canonical paths compare case-insensitively on Windows (NTFS is case-insensitive).
fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    } else {
        a == b
    }
}

/// Root paths from a `projects.list` answer (`[{ rootPath }]`).
pub fn project_roots_from_list(value: &serde_json::Value) -> Result<Vec<String>, String> {
    let projects = value
        .as_array()
        .ok_or_else(|| "projects.list did not return an array".to_string())?;
    Ok(projects
        .iter()
        .filter_map(|project| project.get("rootPath")?.as_str().map(str::to_string))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tempfile::TempDir;

    fn as_string(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    fn block_on<F: Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("runtime")
            .block_on(future)
    }

    #[test]
    fn accepts_a_registered_root_and_serves_later_checks_from_the_cache() {
        let dir = TempDir::new().unwrap();
        let roots = RegisteredRoots::default();
        let calls = AtomicUsize::new(0);
        let registered = vec![as_string(dir.path())];

        for _ in 0..3 {
            let list = registered.clone();
            let canonical = block_on(roots.ensure(dir.path(), || {
                calls.fetch_add(1, Ordering::SeqCst);
                async move { Ok(list) }
            }))
            .expect("registered root");
            assert_eq!(canonical, std::fs::canonicalize(dir.path()).unwrap());
        }
        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "only the first miss fetches"
        );
    }

    #[test]
    fn a_miss_refreshes_once_then_fails_not_registered() {
        let registered = TempDir::new().unwrap();
        let other = TempDir::new().unwrap();
        let roots = RegisteredRoots::default();
        let calls = AtomicUsize::new(0);

        let err = block_on(roots.ensure(other.path(), || {
            calls.fetch_add(1, Ordering::SeqCst);
            let list = vec![as_string(registered.path())];
            async move { Ok(list) }
        }))
        .unwrap_err();
        assert!(matches!(err, FsError::NotRegistered(_)), "got {err:?}");
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        // A project registered after the cache was filled is found by the refresh on miss.
        let list = vec![as_string(registered.path()), as_string(other.path())];
        block_on(roots.ensure(other.path(), || {
            calls.fetch_add(1, Ordering::SeqCst);
            async move { Ok(list) }
        }))
        .expect("refreshed cache now holds the new root");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn subfolders_parents_missing_paths_and_fetch_failures_are_not_registered() {
        let parent = TempDir::new().unwrap();
        let repo = parent.path().join("repo");
        std::fs::create_dir_all(repo.join("sub")).unwrap();
        let roots = RegisteredRoots::default();
        let registered = vec![as_string(&repo)];

        for candidate in [
            repo.join("sub"),
            parent.path().to_path_buf(),
            parent.path().join("repo2"),
            repo.join("sub").join(".."),
        ] {
            let list = registered.clone();
            let result = block_on(roots.ensure(&candidate, || async move { Ok(list) }));
            match candidate.ends_with("..") {
                // `repo/sub/..` canonically IS the registered root.
                true => assert!(result.is_ok(), "{candidate:?} should resolve to the root"),
                false => assert!(
                    matches!(result, Err(FsError::NotRegistered(_))),
                    "{candidate:?} must not be accepted, got {result:?}"
                ),
            }
        }

        let fresh = RegisteredRoots::default();
        let err = block_on(fresh.ensure(&repo, || async {
            Err::<Vec<String>, String>("core unavailable".to_string())
        }))
        .unwrap_err();
        assert!(matches!(err, FsError::NotRegistered(_)), "got {err:?}");
    }

    #[test]
    fn reads_root_paths_from_a_projects_list_answer() {
        let answer = serde_json::json!([
            { "id": "p1", "rootPath": "C:/work/a" },
            { "id": "p2", "rootPath": "C:/work/b" },
            { "id": "broken" }
        ]);
        assert_eq!(
            project_roots_from_list(&answer).unwrap(),
            vec!["C:/work/a".to_string(), "C:/work/b".to_string()]
        );
        assert!(project_roots_from_list(&serde_json::json!({})).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn compares_roots_case_insensitively_on_windows() {
        let dir = TempDir::new().unwrap();
        let roots = RegisteredRoots::default();
        let upper = as_string(dir.path()).to_uppercase();
        let list = vec![upper];
        let lower = PathBuf::from(as_string(dir.path()).to_lowercase());
        block_on(roots.ensure(&lower, || async move { Ok(list) }))
            .expect("case-only differences are the same root on Windows");
    }
}
