use crate::fs::read::resolve_within_root;
use crate::fs::{sha256_hex, FsError, WriteFileResult, MAX_READ_BYTES_CEILING};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Largest file the editor may save (ADR-0017 §3).
pub const MAX_WRITE_BYTES: usize = 2 * 1024 * 1024;

/// Saves `content` (UTF-8 text) at `rel_path` inside `root` (ADR-0017).
///
/// - Same path validation as reads (`resolve_within_root`), plus no writes inside `.git/`.
/// - `expected_hash` is the SHA-256 the editor read; a different file on disk is `Conflict`.
///   `None` means "create a new file only": an existing file is `Exists`.
/// - A file that used CRLF line endings keeps them (the editor hands back LF text).
/// - Atomic: temp file in the same directory, `sync_all`, then `rename` over the target.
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
        return Err(FsError::ReservedName(rel_path.to_string()));
    }
    let scoped = resolve_within_root(root, rel_path)?;
    let too_large = || FsError::TooLarge {
        path: scoped.rel.clone(),
        limit: MAX_WRITE_BYTES,
    };
    if content.len() > MAX_WRITE_BYTES {
        return Err(too_large());
    }

    let (target, bytes) = match (&scoped.existing, expected_hash) {
        (Some(existing), _) if existing.is_dir() => {
            return Err(FsError::IsDirectory(scoped.rel.clone()));
        }
        (Some(_), None) => return Err(FsError::Exists(scoped.rel.clone())),
        // The file was deleted since the editor read it.
        (None, Some(_)) => return Err(FsError::Conflict(scoped.rel.clone())),
        (None, None) => (
            scoped.parent.join(&scoped.file_name),
            content.as_bytes().to_vec(),
        ),
        (Some(existing), Some(expected)) => {
            // The editor never holds a hash for files above the read ceiling.
            if std::fs::metadata(existing)?.len() > MAX_READ_BYTES_CEILING as u64 {
                return Err(FsError::Conflict(scoped.rel.clone()));
            }
            let current = std::fs::read(existing)?;
            if !sha256_hex(&current).eq_ignore_ascii_case(expected.trim()) {
                return Err(FsError::Conflict(scoped.rel.clone()));
            }
            (existing.clone(), with_line_endings_of(&current, content))
        }
    };

    if bytes.len() > MAX_WRITE_BYTES {
        return Err(too_large());
    }
    replace_atomically(&target, &bytes)?;

    Ok(WriteFileResult {
        path: scoped.rel.clone(),
        hash: sha256_hex(&bytes),
        size_bytes: bytes.len() as u64,
    })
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

/// Writes `.<name>.hs-tmp-<rand>` next to `target`, syncs it and renames it over `target`
/// (`MoveFileExW` with replace on Windows). On any error the temp file is removed.
fn replace_atomically(target: &Path, bytes: &[u8]) -> Result<(), FsError> {
    let dir = target
        .parent()
        .ok_or_else(|| FsError::NotFound(target.display().to_string()))?;
    let name = target
        .file_name()
        .ok_or_else(|| FsError::NotFound(target.display().to_string()))?
        .to_string_lossy()
        .into_owned();
    let temp = dir.join(format!(".{name}.hs-tmp-{}", temp_suffix()));

    // `create_new`: never truncate or later delete a file this call did not create.
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let result = (|| -> std::io::Result<()> {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fail_point_after_temp_file()?;
        std::fs::rename(&temp, target)
    })();
    if let Err(err) = result {
        let _ = std::fs::remove_file(&temp);
        return Err(FsError::Io(err));
    }
    Ok(())
}

#[cfg(test)]
thread_local! {
    static FAIL_AFTER_TEMP_FILE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Test-only: the next write on this thread fails right after its temp file is written.
#[cfg(test)]
fn fail_after_temp_file_for_this_thread() {
    FAIL_AFTER_TEMP_FILE.with(|flag| flag.set(true));
}

#[cfg(test)]
fn fail_point_after_temp_file() -> std::io::Result<()> {
    if FAIL_AFTER_TEMP_FILE.with(|flag| flag.replace(false)) {
        return Err(std::io::Error::other("injected failure after temp file"));
    }
    Ok(())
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
        for bad in [".git/config", ".GIT/hooks-pre-commit", "sub/.git/x"] {
            let err = write_scoped_file(dir.path(), bad, "x", None).unwrap_err();
            assert!(
                matches!(err, FsError::ReservedName(_)),
                "expected ReservedName for {bad:?}, got {err:?}"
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
        if !make_junction(&junction, &outside) {
            eprintln!("SKIPPED: `mklink /J` failed; junction escape not exercised");
            return;
        }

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
