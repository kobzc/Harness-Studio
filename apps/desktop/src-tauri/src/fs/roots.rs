use crate::fs::FsError;
use serde::Deserialize;
use std::future::Future;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisteredProject {
    pub id: String,
    pub root_path: String,
}

/// Resolves a root against the current project registry for one filesystem operation.
pub async fn require_registered_root<F, Fut>(root: &Path, fetch: F) -> Result<PathBuf, FsError>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<Vec<String>, String>>,
{
    let not_registered = || FsError::NotRegistered(root.display().to_string());
    let listed = fetch().await.map_err(|_| not_registered())?;
    let candidate = root.to_path_buf();
    // Canonicalizing a registered directory can block on an offline volume.
    tokio::task::spawn_blocking(move || {
        let canonical = std::fs::canonicalize(candidate).ok()?;
        listed
            .iter()
            .filter_map(|path| std::fs::canonicalize(path).ok())
            .any(|path| same_path(&path, &canonical))
            .then_some(canonical)
    })
    .await
    .ok()
    .flatten()
    .ok_or_else(not_registered)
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
    fn checks_the_current_registry_once_per_operation() {
        let dir = TempDir::new().unwrap();
        let calls = AtomicUsize::new(0);
        let registered = vec![as_string(dir.path())];

        for _ in 0..3 {
            let list = registered.clone();
            let canonical = block_on(require_registered_root(dir.path(), || {
                calls.fetch_add(1, Ordering::SeqCst);
                async move { Ok(list) }
            }))
            .expect("registered root");
            assert_eq!(canonical, std::fs::canonicalize(dir.path()).unwrap());
        }
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn a_root_must_still_be_registered_for_each_operation() {
        let dir = TempDir::new().unwrap();
        let listed = vec![as_string(dir.path())];
        block_on(require_registered_root(dir.path(), || async { Ok(listed) }))
            .expect("registered root");

        let unavailable = block_on(require_registered_root(dir.path(), || async {
            Err("core unavailable".to_string())
        }));
        assert!(matches!(unavailable, Err(FsError::NotRegistered(_))));

        let after_removal = block_on(require_registered_root(dir.path(), || async { Ok(vec![]) }));
        assert!(matches!(after_removal, Err(FsError::NotRegistered(_))));

        let listed = vec![as_string(dir.path())];
        block_on(require_registered_root(dir.path(), || async { Ok(listed) }))
            .expect("registered again");
    }

    #[test]
    fn a_read_admitted_before_revocation_can_finish_without_admitting_new_reads() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("fixture.txt"), "in flight").unwrap();
        let admitted = block_on(require_registered_root(dir.path(), || async {
            Ok(vec![as_string(dir.path())])
        }))
        .unwrap();

        let later = block_on(require_registered_root(dir.path(), || async { Ok(vec![]) }));
        assert!(matches!(later, Err(FsError::NotRegistered(_))));
        let completed = crate::fs::read_scoped_file(&admitted, "fixture.txt", None).unwrap();
        assert_eq!(completed.content.as_deref(), Some("in flight"));
    }

    #[test]
    fn a_missing_registration_fails_after_one_lookup() {
        let registered = TempDir::new().unwrap();
        let other = TempDir::new().unwrap();
        let calls = AtomicUsize::new(0);

        let err = block_on(require_registered_root(other.path(), || {
            calls.fetch_add(1, Ordering::SeqCst);
            let list = vec![as_string(registered.path())];
            async move { Ok(list) }
        }))
        .unwrap_err();
        assert!(matches!(err, FsError::NotRegistered(_)), "got {err:?}");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn subfolders_parents_and_missing_paths_are_not_registered() {
        let parent = TempDir::new().unwrap();
        let repo = parent.path().join("repo");
        std::fs::create_dir_all(repo.join("sub")).unwrap();
        let registered = vec![as_string(&repo)];

        for candidate in [
            repo.join("sub"),
            parent.path().to_path_buf(),
            parent.path().join("repo2"),
            repo.join("sub").join(".."),
        ] {
            let list = registered.clone();
            let result = block_on(require_registered_root(
                &candidate,
                || async move { Ok(list) },
            ));
            match candidate.ends_with("..") {
                // `repo/sub/..` canonically IS the registered root.
                true => assert!(result.is_ok(), "{candidate:?} should resolve to the root"),
                false => assert!(
                    matches!(result, Err(FsError::NotRegistered(_))),
                    "{candidate:?} must not be accepted, got {result:?}"
                ),
            }
        }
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
        let upper = as_string(dir.path()).to_uppercase();
        let list = vec![upper];
        let lower = PathBuf::from(as_string(dir.path()).to_lowercase());
        block_on(require_registered_root(&lower, || async move { Ok(list) }))
            .expect("case-only differences are the same root on Windows");
    }
}
