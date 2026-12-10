use crate::fs::read::resolve_within_root;
use crate::fs::{sha256_hex, FsError, WriteFileResult, MAX_READ_BYTES_CEILING};
use std::collections::hash_map::DefaultHasher;
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
use std::path::{Component, Path};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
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
/// - Syncs a sibling temp file and rechecks identity and hash before replacement. On Windows
///   a late competing version is retained as a recovery file and reported to the editor.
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

    // Canonical destinations use the same lock, including when reached through a link.
    static WRITERS: [Mutex<()>; 64] = [const { Mutex::new(()) }; 64];
    let mut key = DefaultHasher::new();
    target.hash(&mut key);
    let _writer = WRITERS[key.finish() as usize % WRITERS.len()]
        .lock()
        .map_err(|_| std::io::Error::other("file writer lock poisoned"))?;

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
            let file = open_for_validation(existing, &scoped.rel, false)?;
            let identity = file_identity(&file)?;
            let current = checked_contents(&file, expected, &scoped.rel)?;
            (
                with_line_endings_of(&current, content),
                Move::Replace { identity, expected },
            )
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
enum Move<'a> {
    /// The target must still be the file and version that we read.
    Replace {
        identity: FileIdentity,
        expected: &'a str,
    },
    /// Never replace: a target that exists by the time of the move is `Exists`.
    CreateNew,
}

/// Writes and syncs a sibling temp file before publishing it. Rechecks the directory before
/// publishing. On error, cleanup of the staging name is best effort.
fn write_atomically(
    root: &Path,
    rel: &str,
    target: &Path,
    bytes: &[u8],
    mode: Move<'_>,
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

    // Do not truncate a pre-existing staging file.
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
        if dir_now != dir {
            return Err(FsError::Conflict(rel.to_string()));
        }
        let reopened = resolve_within_root(root, rel)?;
        if reopened.root != root {
            return Err(FsError::Conflict(rel.to_string()));
        }
        match mode {
            Move::Replace { identity, expected } => {
                if reopened.existing.as_deref() != Some(target) {
                    return Err(FsError::Conflict(rel.to_string()));
                }
                let file = open_for_validation(target, rel, true)?;
                verify_snapshot(&file, identity, expected, rel)?;
                replace_checked(&temp, target, identity, expected, rel)?;
                drop(file);
            }
            Move::CreateNew => {
                if reopened.parent != dir {
                    return Err(FsError::Conflict(rel.to_string()));
                }
                if reopened.existing.is_some() {
                    return Err(FsError::Exists(rel.to_string()));
                }
                publish_new(&temp, target).map_err(|err| {
                    if err.kind() == std::io::ErrorKind::AlreadyExists {
                        FsError::Exists(rel.to_string())
                    } else {
                        FsError::Io(err)
                    }
                })?;
            }
        }
        Ok(())
    })();
    if result.is_err() || (cfg!(not(windows)) && mode == Move::CreateNew) {
        // Only the hard-link publication leaves the staging name on success.
        let _ = std::fs::remove_file(&temp);
    }
    result
}

type FileIdentity = (u64, u64);

#[cfg(windows)]
fn file_identity(file: &File) -> std::io::Result<FileIdentity> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };

    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // A live File owns this handle and the API fills the supplied structure synchronously.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok((
        u64::from(info.dwVolumeSerialNumber),
        u64::from(info.nFileIndexHigh) << 32 | u64::from(info.nFileIndexLow),
    ))
}

#[cfg(unix)]
fn file_identity(file: &File) -> std::io::Result<FileIdentity> {
    use std::os::unix::fs::MetadataExt;
    let metadata = file.metadata()?;
    Ok((metadata.dev(), metadata.ino()))
}

fn open_for_validation(path: &Path, rel: &str, deny_writers: bool) -> Result<File, FsError> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    if deny_writers {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ};
        // Keep the target open until the replacement returns. Delete sharing is needed
        // by ReplaceFileW; its backup preserves any late name substitution.
        options.share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE);
    }
    #[cfg(not(windows))]
    let _ = deny_writers;

    options.open(path).map_err(|error| {
        #[cfg(windows)]
        if error.raw_os_error()
            == Some(windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION as i32)
        {
            return FsError::Conflict(rel.to_string());
        }
        if error.kind() == std::io::ErrorKind::NotFound {
            FsError::Conflict(rel.to_string())
        } else {
            FsError::Io(error)
        }
    })
}

fn checked_contents(file: &File, expected: &str, rel: &str) -> Result<Vec<u8>, FsError> {
    let mut bytes = Vec::new();
    file.take(MAX_READ_BYTES_CEILING as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > MAX_READ_BYTES_CEILING
        || !sha256_hex(&bytes).eq_ignore_ascii_case(expected.trim())
    {
        return Err(FsError::Conflict(rel.to_string()));
    }
    Ok(bytes)
}

fn verify_snapshot(
    file: &File,
    identity: FileIdentity,
    expected: &str,
    rel: &str,
) -> Result<(), FsError> {
    if file_identity(file)? != identity {
        return Err(FsError::Conflict(rel.to_string()));
    }
    checked_contents(file, expected, rel)?;
    Ok(())
}

#[cfg(windows)]
fn replace_checked(
    temp: &Path,
    target: &Path,
    identity: FileIdentity,
    expected: &str,
    rel: &str,
) -> Result<(), FsError> {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null;
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;

    let as_wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let backup = target.with_file_name(format!(".hs-recovery-{}.bak", temp_suffix()));
    let target = as_wide(target);
    let temp = as_wide(temp);
    let backup_wide = as_wide(&backup);
    #[cfg(test)]
    BEFORE_REPLACE.with(|slot| slot.borrow_mut().take().map_or(Ok(()), |hook| hook()))?;
    // All three pointers reference live, NUL-terminated paths in the same directory.
    let replaced = unsafe {
        ReplaceFileW(
            target.as_ptr(),
            temp.as_ptr(),
            backup_wide.as_ptr(),
            0,
            null(),
            null(),
        )
    };
    let recovery = || FsError::WriteRecovery(backup.display().to_string());
    if replaced == 0 {
        let error = std::io::Error::last_os_error();
        if backup.exists() {
            return Err(recovery());
        }
        return Err(FsError::Io(error));
    }

    let displaced = open_for_validation(&backup, rel, true).map_err(|_| recovery())?;
    verify_snapshot(&displaced, identity, expected, rel).map_err(|_| recovery())?;
    std::fs::remove_file(&backup).map_err(|_| recovery())?;
    Ok(())
}

#[cfg(not(windows))]
fn replace_checked(
    temp: &Path,
    target: &Path,
    _identity: FileIdentity,
    _expected: &str,
    _rel: &str,
) -> Result<(), FsError> {
    Ok(std::fs::rename(temp, target)?)
}

/// Publishes the staged file with a same-volume rename, including on volumes without hard links.
#[cfg(windows)]
fn publish_new(temp: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;

    let temp: Vec<u16> = temp.as_os_str().encode_wide().chain([0]).collect();
    let target: Vec<u16> = target.as_os_str().encode_wide().chain([0]).collect();
    // Both paths are live and NUL-terminated. Zero flags forbid replacement and copy fallback.
    if unsafe { MoveFileExW(temp.as_ptr(), target.as_ptr(), 0) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(windows))]
fn publish_new(temp: &Path, target: &Path) -> std::io::Result<()> {
    // If the filesystem cannot link the staged file, return the error without opening the target.
    std::fs::hard_link(temp, target)
}

/// What a test runs right after the temp file is written, before it is moved into place.
#[cfg(test)]
type AfterTempFileHook = Box<dyn FnOnce() -> std::io::Result<()>>;

#[cfg(test)]
thread_local! {
    static AFTER_TEMP_FILE: std::cell::RefCell<Option<AfterTempFileHook>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(all(test, windows))]
thread_local! {
    static BEFORE_REPLACE: std::cell::RefCell<Option<AfterTempFileHook>> =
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
    fn concurrent_editor_writes_from_the_same_hash_have_one_winner() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("race.md");
        fs::write(&path, b"original").unwrap();
        let start = std::sync::Barrier::new(2);
        let writes = std::thread::scope(|threads| {
            let save = |text| {
                start.wait();
                write_scoped_file(dir.path(), "race.md", text, Some(&sha256_hex(b"original")))
            };
            let first = threads.spawn(move || save("first"));
            let second = threads.spawn(move || save("second"));
            [first.join().unwrap(), second.join().unwrap()]
        });
        assert_eq!(writes.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(
            writes
                .iter()
                .filter(|result| matches!(result, Err(FsError::Conflict(_))))
                .count(),
            1
        );
        let winning_hash = writes.into_iter().find_map(Result::ok).unwrap().hash;
        assert_eq!(sha256_hex(&fs::read(path).unwrap()), winning_hash);
        assert!(temp_leftovers(dir.path()).is_empty());
    }

    #[test]
    fn detects_an_external_write_after_the_temporary_file_is_synced() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("race.md");
        fs::write(&path, b"original").unwrap();
        let external = path.clone();
        after_temp_file_for_this_thread(move || fs::write(external, b"external"));
        let result = write_scoped_file(
            dir.path(),
            "race.md",
            "editor",
            Some(&sha256_hex(b"original")),
        );
        assert!(matches!(result, Err(FsError::Conflict(_))), "{result:?}");
        assert_eq!(fs::read(&path).unwrap(), b"external");
        assert!(temp_leftovers(dir.path()).is_empty());
    }

    #[test]
    fn detects_a_replacement_with_the_same_bytes_after_sync() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("race.md");
        fs::write(&path, b"original").unwrap();
        let external = path.clone();
        after_temp_file_for_this_thread(move || {
            fs::rename(&external, external.with_extension("old"))?;
            fs::write(external, b"original")
        });
        let result = write_scoped_file(
            dir.path(),
            "race.md",
            "editor",
            Some(&sha256_hex(b"original")),
        );
        assert!(matches!(result, Err(FsError::Conflict(_))), "{result:?}");
        assert_eq!(fs::read(&path).unwrap(), b"original");
    }

    #[cfg(windows)]
    #[test]
    fn preserves_a_late_replacement_under_a_recovery_name() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("race.md");
        fs::write(&path, b"original").unwrap();
        let external = path.clone();
        BEFORE_REPLACE.with(|slot| {
            *slot.borrow_mut() = Some(Box::new(move || {
                fs::rename(&external, external.with_extension("old"))?;
                fs::write(external, b"external")
            }));
        });
        let result = write_scoped_file(
            dir.path(),
            "race.md",
            "editor",
            Some(&sha256_hex(b"original")),
        );
        let Err(FsError::WriteRecovery(recovery)) = result else {
            panic!("expected a recovery file, got {result:?}");
        };
        assert_eq!(fs::read(recovery).unwrap(), b"external");
        assert_eq!(fs::read(path).unwrap(), b"editor");
        assert!(temp_leftovers(dir.path()).is_empty());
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

    #[test]
    fn create_only_rejects_a_project_alias_that_changed_destination() {
        let repo = TempDir::new().unwrap();
        let root = repo.path().to_path_buf();
        let original = root.join("original");
        let alternate = root.join("alternate");
        let alias = root.join("docs");
        fs::create_dir(&original).unwrap();
        fs::create_dir(&alternate).unwrap();

        #[cfg(windows)]
        let link = |alias: &Path, target: &Path| {
            if make_junction(alias, target) {
                Ok(())
            } else {
                Err(std::io::Error::other(
                    "could not create the fixture junction",
                ))
            }
        };
        #[cfg(unix)]
        let link = |alias: &Path, target: &Path| std::os::unix::fs::symlink(target, alias);
        link(&alias, &original).unwrap();
        let changed = alternate.clone();
        after_temp_file_for_this_thread(move || {
            #[cfg(windows)]
            fs::remove_dir(&alias)?;
            #[cfg(unix)]
            fs::remove_file(&alias)?;
            link(&alias, &changed)
        });

        let result = write_scoped_file(&root, "docs/draft.md", "new draft", None);
        assert!(
            matches!(result, Err(FsError::Conflict(_))),
            "got {result:?}"
        );
        assert!(fs::read_dir(original).unwrap().next().is_none());
        assert!(fs::read_dir(alternate).unwrap().next().is_none());
    }

    #[cfg(windows)]
    #[test]
    fn create_only_leaves_the_destination_absent_when_the_staged_file_cannot_be_moved() {
        use std::cell::RefCell;
        use std::os::windows::fs::OpenOptionsExt;
        use std::rc::Rc;
        use windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION;
        use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};

        let dir = TempDir::new().unwrap();
        let fixture = dir.path().to_path_buf();
        let open_staging_file = Rc::new(RefCell::new(None));
        let hold_until_publish = Rc::clone(&open_staging_file);
        after_temp_file_for_this_thread(move || {
            let staged = temp_leftovers(&fixture);
            assert_eq!(staged.len(), 1);
            let mut open = fs::OpenOptions::new();
            // Simulate a reader that lets others read and write but prevents a rename.
            open.read(true)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE);
            *hold_until_publish.borrow_mut() = Some(open.open(fixture.join(&staged[0]))?);
            assert!(!fixture.join("novo.md").exists());
            Ok(())
        });

        let result = write_scoped_file(dir.path(), "novo.md", "conteúdo integral", None);
        drop(open_staging_file);
        assert!(
            matches!(&result, Err(FsError::Io(err))
                if err.raw_os_error() == Some(ERROR_SHARING_VIOLATION as i32)),
            "got {result:?}"
        );
        assert!(!dir.path().join("novo.md").exists());
        dir.close().unwrap();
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
