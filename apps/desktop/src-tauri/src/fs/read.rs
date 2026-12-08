use crate::fs::{path_to_forward_slash, FsError, ReadFileResult};
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

pub const DEFAULT_MAX_READ_BYTES: usize = 1024 * 1024;
pub const MAX_READ_BYTES_CEILING: usize = 16 * 1024 * 1024;

const RESERVED_DEVICE_NAMES: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];

fn effective_read_limit(max_bytes: Option<usize>) -> usize {
    max_bytes
        .unwrap_or(DEFAULT_MAX_READ_BYTES)
        .min(MAX_READ_BYTES_CEILING)
}

/// `CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`, with any extension, any case.
fn is_reserved_device_name(segment: &str) -> bool {
    let base = segment
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    if RESERVED_DEVICE_NAMES.contains(&base.as_str()) {
        return true;
    }
    let bytes = base.as_bytes();
    bytes.len() == 4
        && (base.starts_with("COM") || base.starts_with("LPT"))
        && (b'1'..=b'9').contains(&bytes[3])
}

/// Validates a project-relative path and returns it with only `Normal` components.
fn validate_and_normalize_relative_path(rel_path: &str) -> Result<PathBuf, FsError> {
    if rel_path.is_empty() || rel_path.contains('\0') {
        return Err(FsError::PathEscapes(rel_path.to_string()));
    }

    if rel_path.starts_with('/') || rel_path.starts_with('\\') {
        return Err(FsError::PathEscapes(rel_path.to_string()));
    }

    // Drive letters (`C:x`), UNC/verbatim prefixes, roots and `..` escape the project.
    for component in Path::new(rel_path).components() {
        match component {
            Component::Prefix(_) | Component::RootDir | Component::ParentDir => {
                return Err(FsError::PathEscapes(rel_path.to_string()));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }

    let mut clean = PathBuf::new();
    for segment in rel_path.split(['/', '\\']) {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return Err(FsError::PathEscapes(rel_path.to_string()));
        }
        // Past the prefix, a `:` names an NTFS Alternate Data Stream (`README.md:Zone.Identifier`,
        // `file::$DATA`, `./C:foo` = stream `foo` of file `C`).
        if segment.contains(':') {
            return Err(FsError::InvalidName(rel_path.to_string()));
        }
        // Windows silently strips a trailing dot or space, so `notes.` would alias `notes`.
        if segment.ends_with('.') || segment.ends_with(' ') {
            return Err(FsError::InvalidName(rel_path.to_string()));
        }
        if is_reserved_device_name(segment) {
            return Err(FsError::ReservedName(rel_path.to_string()));
        }
        clean.push(segment);
    }

    if clean.as_os_str().is_empty() {
        return Err(FsError::IsDirectory(String::new()));
    }

    // Defense-in-depth: every component of the constructed relative path must be strictly Normal.
    if !clean
        .components()
        .all(|component| matches!(component, Component::Normal(_)))
    {
        return Err(FsError::PathEscapes(rel_path.to_string()));
    }

    Ok(clean)
}

/// A project-relative path resolved inside its (canonical) project root.
#[derive(Debug)]
pub(crate) struct ScopedPath {
    /// Canonical project root.
    pub root: PathBuf,
    /// Forward-slash relative path, as shown to the UI.
    pub rel: String,
    /// Canonical target when it exists (always inside the root).
    pub existing: Option<PathBuf>,
    /// Canonical parent directory (always inside the root) and file name, for a missing target.
    pub parent: PathBuf,
    pub file_name: OsString,
}

/// Shared by read and write: validates `rel_path` and resolves it inside the canonical `root`.
/// Symlinks and junctions are followed by `canonicalize`, then the result must still start with
/// the canonical root, so links pointing outside (and sibling-prefix tricks) are rejected.
pub(crate) fn resolve_within_root(root: &Path, rel_path: &str) -> Result<ScopedPath, FsError> {
    let clean_rel = validate_and_normalize_relative_path(rel_path)?;

    let canonical_root = std::fs::canonicalize(root)
        .map_err(|_| FsError::InvalidRoot(root.display().to_string()))?;
    if !canonical_root.is_dir() {
        return Err(FsError::InvalidRoot(root.display().to_string()));
    }

    let normalized_rel = path_to_forward_slash(&clean_rel);
    let inside = |path: &Path| path.starts_with(&canonical_root) && path != canonical_root;
    let file_name = clean_rel
        .file_name()
        .map(OsString::from)
        .ok_or_else(|| FsError::IsDirectory(normalized_rel.clone()))?;

    match std::fs::canonicalize(canonical_root.join(&clean_rel)) {
        Ok(target) => {
            if !inside(&target) {
                return Err(FsError::PathEscapes(rel_path.to_string()));
            }
            let parent = target
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| canonical_root.clone());
            Ok(ScopedPath {
                root: canonical_root,
                rel: normalized_rel,
                existing: Some(target),
                parent,
                file_name,
            })
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            let parent_rel = clean_rel.parent().unwrap_or_else(|| Path::new(""));
            let parent = match std::fs::canonicalize(canonical_root.join(parent_rel)) {
                Ok(path) => path,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                    return Err(FsError::NotFound(normalized_rel));
                }
                Err(err) => return Err(FsError::Io(err)),
            };
            if !parent.starts_with(&canonical_root) {
                return Err(FsError::PathEscapes(rel_path.to_string()));
            }
            if !parent.is_dir() {
                return Err(FsError::NotFound(normalized_rel));
            }
            Ok(ScopedPath {
                root: canonical_root,
                rel: normalized_rel,
                existing: None,
                parent,
                file_name,
            })
        }
        Err(err) => Err(FsError::Io(err)),
    }
}

/// Lowercase hex SHA-256 of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn trim_incomplete_utf8_tail(bytes: &mut Vec<u8>) {
    if let Err(err) = std::str::from_utf8(bytes) {
        if err.error_len().is_none() {
            let valid_up_to = err.valid_up_to();
            bytes.truncate(valid_up_to);
        }
    }
}

pub fn read_scoped_file(
    root: &Path,
    rel_path: &str,
    max_bytes: Option<usize>,
) -> Result<ReadFileResult, FsError> {
    let scoped = resolve_within_root(root, rel_path)?;
    let normalized_rel = scoped.rel;
    let canonical_target = scoped
        .existing
        .ok_or_else(|| FsError::NotFound(normalized_rel.clone()))?;
    if canonical_target.is_dir() {
        return Err(FsError::IsDirectory(normalized_rel));
    }

    let limit = effective_read_limit(max_bytes);
    let file = std::fs::File::open(&canonical_target)?;
    let metadata = file.metadata()?;
    if metadata.is_dir() {
        return Err(FsError::IsDirectory(normalized_rel));
    }
    let size_bytes = metadata.len();

    // Files up to the ceiling are read whole so the hash covers every byte on disk; larger ones
    // are read only up to the limit and carry no hash (they can never be saved by the editor).
    let mut buf = Vec::new();
    let hash = if size_bytes <= MAX_READ_BYTES_CEILING as u64 {
        file.take(MAX_READ_BYTES_CEILING as u64 + 1)
            .read_to_end(&mut buf)?;
        (buf.len() <= MAX_READ_BYTES_CEILING).then(|| sha256_hex(&buf))
    } else {
        let read_cap = (limit as u64).saturating_add(1);
        file.take(read_cap).read_to_end(&mut buf)?;
        None
    };

    let truncated = buf.len() > limit;
    if truncated {
        buf.truncate(limit);
    }

    if buf.contains(&0) {
        return Ok(ReadFileResult {
            path: normalized_rel,
            content: None,
            binary: true,
            truncated,
            lossy: false,
            size_bytes,
            hash,
        });
    }

    if truncated {
        trim_incomplete_utf8_tail(&mut buf);
    }

    let (content, lossy) = match String::from_utf8(buf) {
        Ok(text) => (text, false),
        Err(err) => (String::from_utf8_lossy(err.as_bytes()).into_owned(), true),
    };

    Ok(ReadFileResult {
        path: normalized_rel,
        content: Some(content),
        binary: false,
        truncated,
        lossy,
        size_bytes,
        hash,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn rejects_parent_traversal_as_path_escapes() {
        let parent = TempDir::new().expect("parent tempdir");
        let project_root = parent.path().join("repo");
        fs::create_dir_all(project_root.join("sub")).unwrap();
        fs::write(parent.path().join("fora.txt"), "secret outside root").unwrap();

        let err1 = read_scoped_file(&project_root, "../fora.txt", None).unwrap_err();
        assert!(
            matches!(err1, FsError::PathEscapes(_)),
            "expected PathEscapes, got {err1:?}"
        );

        let err2 = read_scoped_file(&project_root, "sub/../../fora.txt", None).unwrap_err();
        assert!(
            matches!(err2, FsError::PathEscapes(_)),
            "expected PathEscapes, got {err2:?}"
        );

        let err3 = read_scoped_file(&project_root, "../nao-existe.txt", None).unwrap_err();
        assert!(
            matches!(err3, FsError::PathEscapes(_)),
            "expected PathEscapes even for missing outside file, got {err3:?}"
        );
    }

    #[test]
    fn rejects_absolute_and_unc_paths_as_path_escapes() {
        let dir = TempDir::new().expect("tempdir");

        for bad in [
            "C:\\Windows\\win.ini",
            "C:relative_drive.txt",
            "\\\\.\\NUL",
            "\\\\?\\C:\\Windows\\win.ini",
            "/etc/passwd",
            "\\\\server\\share\\secret.txt",
        ] {
            let err = read_scoped_file(dir.path(), bad, None).unwrap_err();
            assert!(
                matches!(err, FsError::PathEscapes(_)),
                "expected PathEscapes for {bad:?}, got {err:?}"
            );
        }
    }

    #[test]
    fn rejects_colons_as_alternate_data_streams() {
        let dir = TempDir::new().expect("tempdir");
        fs::write(dir.path().join("README.md"), "readme").unwrap();

        // Past the first segment a drive letter is just `name:stream` (NTFS ADS).
        for bad in [
            "./C:foo",
            ".\\D:secret.txt",
            "sub/C:bar.txt",
            "README.md:Zone.Identifier",
            "sub/file.txt::$DATA",
        ] {
            let err = read_scoped_file(dir.path(), bad, None).unwrap_err();
            assert!(
                matches!(err, FsError::InvalidName(_)),
                "expected InvalidName for {bad:?}, got {err:?}"
            );
        }
    }

    #[test]
    fn returns_the_sha256_of_the_whole_file_and_flags_lossy_utf8() {
        let dir = TempDir::new().expect("tempdir");
        fs::write(dir.path().join("crlf.txt"), "um\r\ndois\r\n").unwrap();
        let result = read_scoped_file(dir.path(), "crlf.txt", None).unwrap();
        assert_eq!(
            result.hash.as_deref(),
            Some(sha256_hex(b"um\r\ndois\r\n").as_str())
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(!result.lossy);
        // Raw bytes are untouched: CRLF stays in the content.
        assert_eq!(result.content.as_deref(), Some("um\r\ndois\r\n"));

        // The hash covers the whole file even when the content is truncated.
        let body = "0123456789".repeat(100);
        fs::write(dir.path().join("long.txt"), &body).unwrap();
        let truncated = read_scoped_file(dir.path(), "long.txt", Some(10)).unwrap();
        assert!(truncated.truncated);
        assert_eq!(
            truncated.hash.as_deref(),
            Some(sha256_hex(body.as_bytes()).as_str())
        );

        // Latin-1 bytes are not UTF-8: decoded lossily and flagged.
        fs::write(dir.path().join("latin1.txt"), b"a\xe7\xe3o").unwrap();
        let lossy = read_scoped_file(dir.path(), "latin1.txt", None).unwrap();
        assert!(lossy.lossy);
        assert!(!lossy.binary);
    }

    #[test]
    fn rejects_sibling_prefix_and_symlink_or_junction_escapes() {
        let parent = TempDir::new().expect("parent tempdir");
        let repo = parent.path().join("repo");
        let repo2 = parent.path().join("repo2");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&repo2).unwrap();
        let outside_file = repo2.join("secret.txt");
        fs::write(&outside_file, "outside sibling secret").unwrap();

        // Sibling prefix collision (`repo` vs `repo2`) via parent traversal.
        let err = read_scoped_file(&repo, "../repo2/secret.txt", None).unwrap_err();
        assert!(
            matches!(err, FsError::PathEscapes(_)),
            "expected PathEscapes for sibling prefix traversal, got {err:?}"
        );

        // Symlink inside `repo` pointing to `repo2/secret.txt` (or NTFS junction fallback on Windows
        // when unprivileged symlink creation returns ERROR_PRIVILEGE_NOT_HELD / 1314).
        #[cfg(windows)]
        {
            let link_file = repo.join("escape_link.txt");
            match std::os::windows::fs::symlink_file(&outside_file, &link_file) {
                Ok(()) => {
                    let link_err = read_scoped_file(&repo, "escape_link.txt", None).unwrap_err();
                    assert!(
                        matches!(link_err, FsError::PathEscapes(_)),
                        "expected PathEscapes for symlink pointing outside root, got {link_err:?}"
                    );
                }
                Err(io_err) if io_err.raw_os_error() == Some(1314) => {
                    // Unprivileged Windows environment: use an NTFS directory junction (`mklink /J`),
                    // which does not require elevation and exercises the exact same canonicalize containment check.
                    let junction = repo.join("junction_to_repo2");
                    let status = std::process::Command::new("cmd")
                        .args([
                            "/C",
                            "mklink",
                            "/J",
                            &junction.to_string_lossy(),
                            &repo2.to_string_lossy(),
                        ])
                        .stdout(std::process::Stdio::null())
                        .stderr(std::process::Stdio::null())
                        .status()
                        .expect("spawn mklink /J");
                    assert!(status.success(), "mklink /J should succeed");
                    let j_err =
                        read_scoped_file(&repo, "junction_to_repo2/secret.txt", None).unwrap_err();
                    assert!(
                        matches!(j_err, FsError::PathEscapes(_)),
                        "expected PathEscapes for junction pointing to sibling repo2, got {j_err:?}"
                    );
                }
                Err(other) => panic!("unexpected error creating symlink: {other:?}"),
            }
        }

        #[cfg(unix)]
        {
            let link_file = repo.join("escape_link.txt");
            std::os::unix::fs::symlink(&outside_file, &link_file).expect("create symlink");
            let link_err = read_scoped_file(&repo, "escape_link.txt", None).unwrap_err();
            assert!(
                matches!(link_err, FsError::PathEscapes(_)),
                "expected PathEscapes for symlink pointing outside root, got {link_err:?}"
            );
        }
    }

    #[test]
    fn clamps_max_bytes_ceiling_safely() {
        assert_eq!(effective_read_limit(None), DEFAULT_MAX_READ_BYTES);
        assert_eq!(effective_read_limit(Some(4096)), 4096);
        assert_eq!(
            effective_read_limit(Some(usize::MAX)),
            MAX_READ_BYTES_CEILING
        );

        let dir = TempDir::new().expect("tempdir");
        fs::write(dir.path().join("small.txt"), "hello").unwrap();

        let result = read_scoped_file(dir.path(), "small.txt", Some(usize::MAX)).unwrap();
        assert_eq!(result.content.as_deref(), Some("hello"));
        assert!(!result.truncated);
        assert!(!result.binary);
    }

    #[test]
    fn rejects_reading_directory_and_trims_mid_utf8_char_cleanly() {
        let dir = TempDir::new().expect("tempdir");
        fs::create_dir_all(dir.path().join("subdir")).unwrap();
        let err = read_scoped_file(dir.path(), "subdir", None).unwrap_err();
        assert!(
            matches!(err, FsError::IsDirectory(_)),
            "expected IsDirectory, got {err:?}"
        );

        // "ação" = 'a' (1) + 'ç' (2) + 'ã' (2) + 'o' (1) = 6 bytes.
        // Cutting at 4 bytes splits 'ã' (bytes 3..5) in half; must cleanly truncate to "aç" (3 bytes).
        fs::write(dir.path().join("utf8.txt"), "ação").unwrap();
        let result = read_scoped_file(dir.path(), "utf8.txt", Some(4)).unwrap();
        assert!(result.truncated);
        assert!(!result.binary);
        assert_eq!(result.content.as_deref(), Some("aç"));
    }

    #[test]
    fn reads_accented_utf8_path_and_content() {
        let dir = TempDir::new().expect("tempdir");
        let nested = dir.path().join("Relatórios de planejamento");
        fs::create_dir_all(&nested).unwrap();
        let expected = "# Plano de ação\nRevisão de métricas e cotações.\n";
        fs::write(nested.join("ação.md"), expected).unwrap();

        let result =
            read_scoped_file(dir.path(), "Relatórios de planejamento/ação.md", None).unwrap();

        assert_eq!(result.path, "Relatórios de planejamento/ação.md");
        assert!(!result.binary);
        assert!(!result.truncated);
        assert_eq!(result.size_bytes, expected.len() as u64);
        assert_eq!(result.content.as_deref(), Some(expected));
    }

    #[test]
    fn detects_binary_file_with_nul_byte() {
        let dir = TempDir::new().expect("tempdir");
        let payload = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
        fs::write(dir.path().join("image.png"), payload).unwrap();

        let result = read_scoped_file(dir.path(), "image.png", None).unwrap();

        assert!(result.binary);
        assert!(result.content.is_none());
        assert!(!result.truncated);
        assert_eq!(result.size_bytes, payload.len() as u64);
    }

    #[test]
    fn truncates_three_mib_file_with_valid_utf8() {
        let dir = TempDir::new().expect("tempdir");
        let target_size: usize = 3 * 1024 * 1024;
        // Include multi-byte UTF-8 characters ('ã' = 2 bytes) so boundary truncation is exercised.
        let chunk = "ação-0123456789\n";
        let mut content = String::with_capacity(target_size + chunk.len());
        while content.len() < target_size {
            content.push_str(chunk);
        }
        content.truncate(target_size - (target_size % chunk.len()));
        while content.len() < target_size {
            content.push('a');
        }
        assert_eq!(content.len(), target_size);
        fs::write(dir.path().join("large.log"), &content).unwrap();

        let result = read_scoped_file(dir.path(), "large.log", None).unwrap();

        assert!(result.truncated);
        assert!(!result.binary);
        assert_eq!(result.size_bytes, target_size as u64);
        let text = result
            .content
            .expect("truncated UTF-8 content should be present");
        assert!(text.len() <= DEFAULT_MAX_READ_BYTES);
        assert!(text.len() >= DEFAULT_MAX_READ_BYTES - 4);
    }
}
