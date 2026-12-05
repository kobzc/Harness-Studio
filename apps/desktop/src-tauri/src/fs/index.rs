use crate::fs::{is_ignored_dir_component, path_to_forward_slash, FileEntry, FsError};
use ignore::WalkBuilder;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct FileIndex {
    root: PathBuf,
    entries: Vec<FileEntry>,
}

impl FileIndex {
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn entries(&self) -> &[FileEntry] {
        &self.entries
    }

    pub fn files(&self) -> impl Iterator<Item = &FileEntry> {
        self.entries.iter().filter(|entry| !entry.is_dir)
    }
}

pub fn build_file_index(root: &Path) -> Result<FileIndex, FsError> {
    let canonical_root = std::fs::canonicalize(root)
        .map_err(|_| FsError::InvalidRoot(root.display().to_string()))?;

    if !canonical_root.is_dir() {
        return Err(FsError::InvalidRoot(root.display().to_string()));
    }

    let mut builder = WalkBuilder::new(&canonical_root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_exclude(true)
        .git_global(false)
        .parents(false)
        .require_git(false)
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            !entry
                .file_name()
                .to_str()
                .is_some_and(is_ignored_dir_component)
        });

    let mut entries = Vec::new();

    for result in builder.build() {
        let Ok(entry) = result else {
            continue;
        };
        if entry.depth() == 0 {
            continue;
        }

        let Ok(rel_path) = entry.path().strip_prefix(&canonical_root) else {
            continue;
        };
        let normalized = path_to_forward_slash(rel_path);
        if normalized.is_empty() {
            continue;
        }

        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let is_dir = metadata.is_dir();
        let size_bytes = if is_dir { 0 } else { metadata.len() };
        let name = entry.file_name().to_string_lossy().into_owned();

        entries.push(FileEntry {
            path: normalized,
            name,
            is_dir,
            size_bytes,
        });
    }

    entries.sort_by(|a, b| a.path.cmp(&b.path));

    Ok(FileIndex {
        root: canonical_root,
        entries,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn respects_gitignore_and_keeps_hidden_project_files() {
        let dir = TempDir::new().expect("tempdir");
        fs::write(dir.path().join(".gitignore"), "*.log\ndist/\n").unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("dist")).unwrap();
        fs::create_dir_all(dir.path().join(".claude")).unwrap();
        fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();
        fs::write(dir.path().join("debug.log"), "ignored log").unwrap();
        fs::write(dir.path().join("dist/bundle.js"), "ignored bundle").unwrap();
        fs::write(dir.path().join(".claude/settings.json"), "{}").unwrap();
        fs::write(dir.path().join(".harness-studio.json"), "{}").unwrap();

        let index = build_file_index(dir.path()).expect("build index");
        let paths: Vec<&str> = index.files().map(|e| e.path.as_str()).collect();

        assert!(paths.contains(&"src/main.rs"));
        assert!(paths.contains(&".claude/settings.json"));
        assert!(paths.contains(&".harness-studio.json"));
        assert!(!paths.contains(&"debug.log"));
        assert!(!paths.contains(&"dist/bundle.js"));
    }

    #[test]
    fn excludes_node_modules_git_and_target_even_without_gitignore() {
        let dir = TempDir::new().expect("tempdir");
        fs::create_dir_all(dir.path().join("node_modules/pkg")).unwrap();
        fs::create_dir_all(dir.path().join(".git/objects")).unwrap();
        fs::create_dir_all(dir.path().join("target/debug")).unwrap();
        fs::write(
            dir.path().join("node_modules/pkg/index.js"),
            "module.exports = 1;",
        )
        .unwrap();
        fs::write(dir.path().join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(dir.path().join("target/debug/app.bin"), "bin").unwrap();
        fs::write(dir.path().join("README.md"), "# Hello\n").unwrap();

        let index = build_file_index(dir.path()).expect("build index");
        let all_paths: Vec<&str> = index.entries().iter().map(|e| e.path.as_str()).collect();

        assert!(all_paths.contains(&"README.md"));
        assert!(!all_paths.iter().any(|p| p.starts_with("node_modules")));
        assert!(!all_paths.iter().any(|p| p.starts_with(".git")));
        assert!(!all_paths.iter().any(|p| p.starts_with("target")));
    }

    #[test]
    fn indexes_accented_utf8_paths_with_forward_slashes() {
        let dir = TempDir::new().expect("tempdir");
        let nested = dir.path().join("Relatórios de planejamento");
        fs::create_dir_all(&nested).unwrap();
        let content = "# Plano de ação\n";
        fs::write(nested.join("ação.md"), content).unwrap();

        let index = build_file_index(dir.path()).expect("build index");
        let entry = index
            .files()
            .find(|e| e.path == "Relatórios de planejamento/ação.md")
            .expect("accented file should be indexed with forward slashes");

        assert_eq!(entry.name, "ação.md");
        assert!(!entry.is_dir);
        assert_eq!(entry.size_bytes, content.len() as u64);
    }
}
