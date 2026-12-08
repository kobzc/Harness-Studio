use crate::fs::read::resolve_within_root;
use crate::fs::{sha256_hex, FsError, WriteFileResult, MAX_READ_BYTES_CEILING};
use std::io::Write;
use std::path::{Component, Path};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Largest file the editor may save (ADR-0017 §3).
pub const MAX_WRITE_BYTES: usize = 2 * 1024 * 1024;

/// Saves `content` (UTF-8 text) at `rel_path` inside `root` (ADR-0017).
///
/// - Same path validation as reads (`resolve_within_root`), plus no writes inside a `.git`
///   directory: checked on the path as typed and again on the canonical target, so 8.3 short
///   names (`GIT~1`) and links into `.git` are refused too (`ProtectedPath`).
/// - `expected_hash` is the SHA-256 the editor read; a different file on disk is `Conflict`.
///   `None` means "create a new file only": an existing file is `Exists`, also when it appears
///   while the save runs.
/// - A file that used CRLF line endings keeps them (the editor hands back LF text).
/// - Atomic: temp file in the same directory, `sync_all`, then moved over the target.
pub fn write_scoped_file(
    root: &Path,
    rel_path: &str,
    content: &str,
    expected_hash: Option<&str>,
) -> Result<WriteFileResult, FsError> {
    if rel_path
        .split(['/', '\\'])
        .any(|segment| segment.eq_ignore_ascii_case(".git"))
    {
        return Err(FsError::ProtectedPath(rel_path.to_string()));
    }
    let scoped = resolve_within_root(root, rel_path)?;
    let target = scoped
        .existing
        .clone()
        .unwrap_or_else(|| scoped.parent.join(&scoped.file_name));
    ensure_editable_location(&scoped.root, &target, &scoped.rel)?;

    let too_large = || FsError::TooLarge {
        path: scoped.rel.clone(),
        limit: MAX_WRITE_BYTES,
    };
    if content.len() > MAX_WRITE_BYTES {
        return Err(too_large());
    }

    let (bytes, mode) = match (&scoped.existing, expected_hash) {
        (Some(existing), _) if existing.is_dir() => {
            return Err(FsError::IsDirectory(scoped.rel.clone()));
        }
        (Some(_), None) => return Err(FsError::Exists(scoped.rel.clone())),
        // The file was deleted since the editor read it.
        (None, Some(_)) => return Err(FsError::Conflict(scoped.rel.clone())),
        (None, None) => (content.as_bytes().to_vec(), Move::CreateNew),
        (Some(existing), Some(expected)) => {
            // The editor never holds a hash for files above the read ceiling.
            if std::fs::metadata(existing)?.len() > MAX_READ_BYTES_CEILING as u64 {
                return Err(FsError::Conflict(scoped.rel.clone()));
            }
            let current = std::fs::read(existing)?;
            if !sha256_hex(&current).eq_ignore_ascii_case(expected.trim()) {
                return Err(FsError::Conflict(scoped.rel.clone()));
            }
            (with_line_endings_of(&current, content), Move::Replace)
        }
    };

    if bytes.len() > MAX_WRITE_BYTES {
        return Err(too_large());
    }
    write_atomically(&scoped.root, &scoped.rel, &target, &bytes, mode)?;

    Ok(WriteFileResult {
        path: scoped.rel.clone(),
        hash: sha256_hex(&bytes),
        size_bytes: bytes.len() as u64,
    })
}

/// `canonical` must sit strictly inside the canonical `root` and not go through a `.git`
/// component (git runs hooks and `core.fsmonitor` from there).
fn ensure_editable_location(root: &Path, canonical: &Path, rel: &str) -> Result<(), FsError> {
    let inner = canonical
        .strip_prefix(root)
        .map_err(|_| FsError::PathEscapes(rel.to_string()))?;
    if inner.as_os_str().is_empty() {
        return Err(FsError::PathEscapes(rel.to_string()));
    }
    let through_git = inner.components().any(|component| match component {
        Component::Normal(name) => name.eq_ignore_ascii_case(".git"),
        _ => true,
    });
    if through_git {
        return Err(FsError::ProtectedPath(rel.to_string()));
    }
    Ok(())
}

/// CRLF when most line breaks of the original file are CRLF; otherwise the text as given.
fn with_line_endings_of(original: &[u8], content: &str) -> Vec<u8> {
    let crlf = original.windows(2).filter(|pair| pair == b"\r\n").count();
    let lf = original.iter().filter(|&&byte| byte == b'\n').count() - crlf;
    if crlf == 0 || crlf < lf {
        return content.as_bytes().to_vec();
    }
    content
        .replace("\r\n", "\n")
        .replace('\n', "\r\n")
        .into_bytes()
}

fn temp_suffix() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default();
    format!(
        "{:x}{:x}{:x}",
        std::process::id(),
        nanos,
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Move {
    /// Rename over the existing target.
    Replace,
    /// Never replace: a target that exists by the time of the move is `Exists`.
    CreateNew,
}

/// Writes `.<name>.hs-tmp-<rand>` next to `target`, syncs it and moves it into place: a rename
/// over the target (`Replace`) or a hard link that fails if the target exists (`CreateNew`).
/// Right before the move the directory is resolved again and re-checked, so a folder swapped for
/// a link since validation cannot redirect the file. On any error the temp file is removed.
fn write_atomically(
    root: &Path,
    rel: &str,
    target: &Path,
    bytes: &[u8],
    mode: Move,
) -> Result<(), FsError> {
    let dir = target
        .parent()
        .ok_or_else(|| FsError::NotFound(rel.to_string()))?;
    let file_name = target
        .file_name()
        .ok_or_else(|| FsError::NotFound(rel.to_string()))?;
    let temp = dir.join(format!(
        ".{}.hs-tmp-{}",
        file_name.to_string_lossy(),
        temp_suffix()
    ));

    // `create_new`: never truncate or later delete a file this call did not create.
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let result = (|| -> Result<(), FsError> {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fail_point_after_temp_file()?;
        let dir_now = std::fs::canonicalize(dir)?;
        ensure_editable_location(root, &dir_now.join(file_name), rel)?;
        match mode {
            Move::Replace => std::fs::rename(&temp, target)?,
            Move::CreateNew => create_new_from(&temp, target, bytes).map_err(|err| {
                if err.kind() == std::io::ErrorKind::AlreadyExists {
                    FsError::Exists(rel.to_string())
                } else {
                    FsError::Io(err)
                }
            })?,
        }
        Ok(())
    })();
    if result.is_err() || mode == Move::CreateNew {
        // After a successful hard link the temp name is a second link to the new file.
        let _ = std::fs::remove_file(&temp);
    }
    result
}

/// Puts the synced `temp` at `target` only if nothing is there (`AlreadyExists` otherwise).
/// A hard link is atomic and never replaces; volumes without hard links (FAT, exFAT) fall back
/// to `create_new` on the target, which still never replaces.
fn create_new_from(temp: &Path, target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    match std::fs::hard_link(temp, target) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => Err(err),
        Err(_) => {
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(target)?;
            let written = file.write_all(bytes).and_then(|()| file.sync_all());
            if written.is_err() {
                // This call created the file, so a partial one is ours to remove.
                drop(file);
                let _ = std::fs::remove_file(target);
            }
            written
        }
    }
}

/// What a test runs right after the temp file is written, before it is moved into place.
#[cfg(test)]
type AfterTempFileHook = Box<dyn FnOnce() -> std::io::Result<()>>;

#[cfg(test)]
thread_local! {
    static AFTER_TEMP_FILE: std::cell::RefCell<Option<AfterTempFileHook>> =
        const { std::cell::RefCell::new(None) };
}

/// Test-only: the next write on this thread runs `hook` right after its temp file is written
/// (an `Err` aborts the write there).
#[cfg(test)]
fn after_temp_file_for_this_thread(hook: impl FnOnce() -> std::io::Result<()> + 'static) {
    AFTER_TEMP_FILE.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
}

/// Test-only: the next write on this thread fails right after its temp file is written.
#[cfg(test)]
fn fail_after_temp_file_for_this_thread() {
    after_temp_file_for_this_thread(|| {
        Err(std::io::Error::other("injected failure after temp file"))
    });
}

#[cfg(test)]
fn fail_point_after_temp_file() -> std::io::Result<()> {
    match AFTER_TEMP_FILE.with(|slot| slot.borrow_mut().take()) {
        Some(hook) => hook(),
        None => Ok(()),
    }
}

#[cfg(not(test))]
fn fail_point_after_temp_file() -> std::io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::{read_scoped_file, sha256_hex};
    use std::fs;
    use tempfile::TempDir;

    fn temp_leftovers(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains(".hs-tmp-"))
            .collect()
    }

    #[test]
    fn overwrites_when_the_expected_hash_matches_and_returns_the_new_hash() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("notes.md"), "old\n").unwrap();
        let read = read_scoped_file(dir.path(), "notes.md", None).unwrap();
        assert_eq!(read.hash.as_deref(), Some(sha256_hex(b"old\n").as_str()));

        let written =
            write_scoped_file(dir.path(), "notes.md", "new\n", read.hash.as_deref()).unwrap();

        assert_eq!(fs::read(dir.path().join("notes.md")).unwrap(), b"new\n");
        assert_eq!(written.path, "notes.md");
        assert_eq!(written.hash, sha256_hex(b"new\n"));
        assert_eq!(written.size_bytes, 4);
        assert!(temp_leftovers(dir.path()).is_empty());
    }

    #[test]
    fn conflict_when_the_disk_changed_since_the_read() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("a.txt"), "v1").unwrap();
        let stale = sha256_hex(b"v1");
        fs::write(dir.path().join("a.txt"), "v2 from another program").unwrap();

        let err = write_scoped_file(dir.path(), "a.txt", "mine", Some(&stale)).unwrap_err();
        assert!(matches!(err, FsError::Conflict(_)), "got {err:?}");
        assert_eq!(
            fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            "v2 from another program"
        );

        // The file vanished since it was read: also a conflict, nothing is created.
        fs::remove_file(dir.path().join("a.txt")).unwrap();
        let err = write_scoped_file(dir.path(), "a.txt", "mine", Some(&stale)).unwrap_err();
        assert!(matches!(err, FsError::Conflict(_)), "got {err:?}");
        assert!(!dir.path().join("a.txt").exists());
    }

    #[test]
    fn null_expected_hash_creates_a_new_file_only() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();

        let created = write_scoped_file(dir.path(), "docs/new.md", "# Novo\n", None).unwrap();
        assert_eq!(created.path, "docs/new.md");
        assert_eq!(
            fs::read_to_string(dir.path().join("docs/new.md")).unwrap(),
            "# Novo\n"
        );

        let err = write_scoped_file(dir.path(), "docs/new.md", "again", None).unwrap_err();
        assert!(matches!(err, FsError::Exists(_)), "got {err:?}");
        assert_eq!(
            fs::read_to_string(dir.path().join("docs/new.md")).unwrap(),
            "# Novo\n"
        );

        // Missing parent folders are not created.
        let err = write_scoped_file(dir.path(), "nope/new.md", "x", None).unwrap_err();
        assert!(matches!(err, FsError::NotFound(_)), "got {err:?}");
    }

    #[test]
    fn keeps_crlf_line_endings_of_the_original_file() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("win.txt"), "um\r\ndois\r\n").unwrap();
        fs::write(dir.path().join("unix.txt"), "um\ndois\n").unwrap();

        // The editor hands back LF text.
        write_scoped_file(
            dir.path(),
            "win.txt",
            "um\ndois\ntrês\n",
            Some(&sha256_hex(b"um\r\ndois\r\n")),
        )
        .unwrap();
        write_scoped_file(
            dir.path(),
            "unix.txt",
            "um\ndois\ntrês\n",
            Some(&sha256_hex(b"um\ndois\n")),
        )
        .unwrap();

        assert_eq!(
            fs::read(dir.path().join("win.txt")).unwrap(),
            "um\r\ndois\r\ntrês\r\n".as_bytes()
        );
        assert_eq!(
            fs::read(dir.path().join("unix.txt")).unwrap(),
            "um\ndois\ntrês\n".as_bytes()
        );
    }

    #[test]
    fn rejects_parent_traversal_and_absolute_paths() {
        let parent = TempDir::new().unwrap();
        let repo = parent.path().join("repo");
        fs::create_dir_all(repo.join("sub")).unwrap();
        fs::write(parent.path().join("fora.txt"), "outside").unwrap();

        for bad in [
            "../fora.txt",
            "sub/../../fora.txt",
            "../novo.txt",
            "C:\\Windows\\win.ini",
            "C:relative.txt",
            "/etc/passwd",
            "\\\\server\\share\\x.txt",
            "\\\\?\\C:\\x.txt",
        ] {
            let err = write_scoped_file(&repo, bad, "x", None).unwrap_err();
            assert!(
                matches!(err, FsError::PathEscapes(_)),
                "expected PathEscapes for {bad:?}, got {err:?}"
            );
        }
        assert_eq!(
            fs::read_to_string(parent.path().join("fora.txt")).unwrap(),
            "outside"
        );
        assert!(!parent.path().join("novo.txt").exists());
    }

    #[test]
    fn rejects_windows_reserved_names_in_any_segment() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("sub")).unwrap();
        for bad in [
            "CON",
            "nul",
            "Aux.txt",
            "prn.tar.gz",
            "COM1",
            "com9.log",
            "LPT1",
            "lpt9.md",
            "sub/con.txt",
            "NUL/file.txt",
            "sub/COM3",
        ] {
            let err = write_scoped_file(dir.path(), bad, "x", None).unwrap_err();
            assert!(
                matches!(err, FsError::ReservedName(_)),
                "expected ReservedName for {bad:?}, got {err:?}"
            );
            let err = read_scoped_file(dir.path(), bad, None).unwrap_err();
            assert!(
                matches!(err, FsError::ReservedName(_)),
                "read: expected ReservedName for {bad:?}, got {err:?}"
            );
        }
        // Lookalikes that are ordinary names.
        for ok in [
            "console.txt",
            "COM10.txt",
            "nullable.ts",
            "sub/lpt.md",
            "auxiliar.rs",
        ] {
            write_scoped_file(dir.path(), ok, "x", None)
                .unwrap_or_else(|err| panic!("{ok:?} should be writable, got {err:?}"));
        }
    }

    #[test]
    fn rejects_alternate_data_streams_and_trailing_dots_or_spaces() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("README.md"), "readme").unwrap();
        for bad in [
            "README.md:Zone.Identifier",
            "README.md::$DATA",
            "sub/file.txt:stream",
            "./C:foo",
            "notes.",
            "notes ",
            "dir./file.txt",
            "dir /file.txt",
        ] {
            let err = write_scoped_file(dir.path(), bad, "x", None).unwrap_err();
            assert!(
                matches!(err, FsError::InvalidName(_)),
                "expected InvalidName for {bad:?}, got {err:?}"
            );
        }
        assert_eq!(
            fs::read_to_string(dir.path().join("README.md")).unwrap(),
            "readme"
        );
    }

    #[test]
    fn refuses_to_write_inside_the_git_directory() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join(".git")).unwrap();
        fs::write(dir.path().join(".git/config"), "[core]").unwrap();
        for bad in [".git/config", ".GIT/hooks-pre-commit", "sub/.git/x", ".git"] {
            let err = write_scoped_file(dir.path(), bad, "x", None).unwrap_err();
            assert!(
                matches!(err, FsError::ProtectedPath(_)),
                "expected ProtectedPath for {bad:?}, got {err:?}"
            );
        }
        assert_eq!(
            fs::read_to_string(dir.path().join(".git/config")).unwrap(),
            "[core]"
        );
    }

    #[test]
    fn rejects_content_above_two_mib() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("big.txt"), "small").unwrap();
        let hash = sha256_hex(b"small");

        let at_limit = "a".repeat(MAX_WRITE_BYTES);
        write_scoped_file(dir.path(), "big.txt", &at_limit, Some(&hash)).expect("2 MiB is allowed");

        let over = "a".repeat(MAX_WRITE_BYTES + 1);
        let err = write_scoped_file(
            dir.path(),
            "big.txt",
            &over,
            Some(&sha256_hex(at_limit.as_bytes())),
        )
        .unwrap_err();
        assert!(matches!(err, FsError::TooLarge { .. }), "got {err:?}");
        assert_eq!(
            fs::metadata(dir.path().join("big.txt")).unwrap().len(),
            MAX_WRITE_BYTES as u64
        );
    }

    #[test]
    fn rejects_writing_a_directory() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("folder")).unwrap();
        let err = write_scoped_file(dir.path(), "folder", "x", Some("00")).unwrap_err();
        assert!(matches!(err, FsError::IsDirectory(_)), "got {err:?}");
    }

    #[test]
    fn a_failure_after_the_temp_file_leaves_the_original_intact_and_no_temp_file() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("keep.txt"), "original").unwrap();

        fail_after_temp_file_for_this_thread();
        let err = write_scoped_file(
            dir.path(),
            "keep.txt",
            "replacement",
            Some(&sha256_hex(b"original")),
        )
        .unwrap_err();

        assert!(matches!(err, FsError::Io(_)), "got {err:?}");
        assert_eq!(
            fs::read_to_string(dir.path().join("keep.txt")).unwrap(),
            "original"
        );
        assert!(
            temp_leftovers(dir.path()).is_empty(),
            "temp file must be removed: {:?}",
            temp_leftovers(dir.path())
        );

        // The hook fires once; the next write succeeds.
        write_scoped_file(
            dir.path(),
            "keep.txt",
            "replacement",
            Some(&sha256_hex(b"original")),
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join("keep.txt")).unwrap(),
            "replacement"
        );
    }

    #[cfg(windows)]
    fn make_junction(link: &Path, target: &Path) -> bool {
        std::process::Command::new("cmd")
            .args([
                "/C",
                "mklink",
                "/J",
                &link.to_string_lossy(),
                &target.to_string_lossy(),
            ])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_pointing_outside_the_root_is_rejected_for_read_and_write() {
        let parent = TempDir::new().unwrap();
        let repo = parent.path().join("repo");
        let outside = parent.path().join("outside");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), "outside secret").unwrap();

        let junction = repo.join("escape");
        // `mklink /J` needs no privileges: a failure here is a broken test, not a skip.
        assert!(
            make_junction(&junction, &outside),
            "`mklink /J` failed; the junction escape must be exercised"
        );

        let err = read_scoped_file(&repo, "escape/secret.txt", None).unwrap_err();
        assert!(matches!(err, FsError::PathEscapes(_)), "read: got {err:?}");

        let err = write_scoped_file(
            &repo,
            "escape/secret.txt",
            "pwned",
            Some(&sha256_hex(b"outside secret")),
        )
        .unwrap_err();
        assert!(
            matches!(err, FsError::PathEscapes(_)),
            "write existing: got {err:?}"
        );

        let err = write_scoped_file(&repo, "escape/new.txt", "pwned", None).unwrap_err();
        assert!(
            matches!(err, FsError::PathEscapes(_)),
            "write new: got {err:?}"
        );

        assert_eq!(
            fs::read_to_string(outside.join("secret.txt")).unwrap(),
            "outside secret"
        );
        assert!(!outside.join("new.txt").exists());
        assert!(temp_leftovers(&outside).is_empty());
    }

    fn git_repo_with_config() -> TempDir {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join(".git/hooks")).unwrap();
        fs::write(dir.path().join(".git/config"), "[core]").unwrap();
        dir
    }

    fn assert_git_untouched(repo: &Path) {
        assert_eq!(
            fs::read_to_string(repo.join(".git/config")).unwrap(),
            "[core]"
        );
        let mut names: Vec<String> = fs::read_dir(repo.join(".git"))
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["config", "hooks"], "nothing new inside .git");
        assert_eq!(fs::read_dir(repo.join(".git/hooks")).unwrap().count(), 0);
    }

    #[cfg(windows)]
    #[test]
    fn the_8_3_short_name_of_git_cannot_reach_the_git_directory() {
        let repo = git_repo_with_config();
        // 8.3 names are a per-volume setting; only a volume that generates them can be bypassed.
        if !repo.path().join("GIT~1").join("config").exists() {
            eprintln!("SKIPPED: this volume gave `.git` no 8.3 short name");
            return;
        }

        for (rel, expected) in [
            ("GIT~1/config", Some(sha256_hex(b"[core]"))),
            ("git~1/config", Some(sha256_hex(b"[core]"))),
            ("GIT~1/hooks/pre-commit", None),
            ("GIT~1/new-file", None),
        ] {
            let err = write_scoped_file(
                repo.path(),
                rel,
                "[core]\n\tfsmonitor = calc.exe\n",
                expected.as_deref(),
            )
            .unwrap_err();
            assert!(
                matches!(err, FsError::ProtectedPath(_)),
                "expected ProtectedPath for {rel:?}, got {err:?}"
            );
        }
        assert_git_untouched(repo.path());
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_to_the_git_directory_inside_the_root_is_rejected() {
        let repo = git_repo_with_config();
        fs::create_dir_all(repo.path().join("sub")).unwrap();
        assert!(
            make_junction(
                &repo.path().join("sub").join("gitlink"),
                &repo.path().join(".git")
            ),
            "`mklink /J` failed"
        );
        assert!(
            make_junction(
                &repo.path().join("hookslink"),
                &repo.path().join(".git").join("hooks")
            ),
            "`mklink /J` failed"
        );

        for (rel, expected) in [
            ("sub/gitlink/config", Some(sha256_hex(b"[core]"))),
            ("sub/gitlink/new-file", None),
            ("hookslink/pre-commit", None),
        ] {
            let err =
                write_scoped_file(repo.path(), rel, "pwned", expected.as_deref()).unwrap_err();
            assert!(
                matches!(err, FsError::ProtectedPath(_)),
                "expected ProtectedPath for {rel:?}, got {err:?}"
            );
        }
        assert_git_untouched(repo.path());
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_swapped_for_a_junction_to_git_after_validation_is_caught_before_the_move() {
        let repo = git_repo_with_config();
        fs::create_dir_all(repo.path().join("docs")).unwrap();
        fs::write(repo.path().join("docs").join("config"), "[core]").unwrap();
        let root = repo.path().to_path_buf();
        let swap = move |root: &Path| {
            fs::rename(root.join("docs"), root.join("docs-old"))?;
            if make_junction(&root.join("docs"), &root.join(".git")) {
                Ok(())
            } else {
                Err(std::io::Error::other("`mklink /J` failed"))
            }
        };

        let swap_root = root.clone();
        after_temp_file_for_this_thread(move || swap(&swap_root));
        let err = write_scoped_file(&root, "docs/new.md", "pwned", None).unwrap_err();
        assert!(
            matches!(err, FsError::ProtectedPath(_)),
            "create: got {err:?}"
        );

        // Same for an overwrite of an existing file whose folder is swapped.
        fs::remove_dir(root.join("docs")).unwrap();
        fs::rename(root.join("docs-old"), root.join("docs")).unwrap();
        let swap_root = root.clone();
        after_temp_file_for_this_thread(move || swap(&swap_root));
        let err = write_scoped_file(
            &root,
            "docs/config",
            "[core]\n\tfsmonitor = calc.exe\n",
            Some(&sha256_hex(b"[core]")),
        )
        .unwrap_err();
        assert!(
            matches!(err, FsError::ProtectedPath(_)),
            "replace: got {err:?}"
        );

        assert_eq!(
            fs::read_to_string(root.join(".git/config")).unwrap(),
            "[core]"
        );
        assert!(!root.join(".git/new.md").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_to_the_git_directory_inside_the_root_is_rejected() {
        let repo = git_repo_with_config();
        std::os::unix::fs::symlink(repo.path().join(".git"), repo.path().join("gitlink")).unwrap();
        for (rel, expected) in [
            ("gitlink/config", Some(sha256_hex(b"[core]"))),
            ("gitlink/new-file", None),
        ] {
            let err =
                write_scoped_file(repo.path(), rel, "pwned", expected.as_deref()).unwrap_err();
            assert!(
                matches!(err, FsError::ProtectedPath(_)),
                "{rel:?}: got {err:?}"
            );
        }
        assert_git_untouched(repo.path());
    }

    #[test]
    fn create_only_fails_with_exists_when_the_file_appears_after_validation() {
        let dir = TempDir::new().unwrap();
        let target = dir.path().join("race.md");
        let racing = target.clone();
        after_temp_file_for_this_thread(move || fs::write(&racing, "written by another program"));

        let err = write_scoped_file(dir.path(), "race.md", "mine", None).unwrap_err();

        assert!(matches!(err, FsError::Exists(_)), "got {err:?}");
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "written by another program"
        );
        assert!(
            temp_leftovers(dir.path()).is_empty(),
            "temp file must be removed: {:?}",
            temp_leftovers(dir.path())
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_pointing_outside_the_root_is_rejected_for_read_and_write() {
        let parent = TempDir::new().unwrap();
        let repo = parent.path().join("repo");
        let outside = parent.path().join("outside");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), "outside secret").unwrap();
        std::os::unix::fs::symlink(&outside, repo.join("escape")).unwrap();

        let err = read_scoped_file(&repo, "escape/secret.txt", None).unwrap_err();
        assert!(matches!(err, FsError::PathEscapes(_)), "got {err:?}");
        let err = write_scoped_file(&repo, "escape/new.txt", "pwned", None).unwrap_err();
        assert!(matches!(err, FsError::PathEscapes(_)), "got {err:?}");
    }
}
