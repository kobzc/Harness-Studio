use crate::fs::{FileIndex, SearchHit};
use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use unicode_normalization::UnicodeNormalization;

pub const DEFAULT_SEARCH_LIMIT: usize = 50;

fn is_combining_mark(ch: char) -> bool {
    matches!(
        ch,
        '\u{0300}'..='\u{036F}'
            | '\u{1AB0}'..='\u{1AFF}'
            | '\u{1DC0}'..='\u{1DFF}'
            | '\u{20D0}'..='\u{20FF}'
            | '\u{FE20}'..='\u{FE2F}'
    )
}

pub(crate) fn fold_accents(input: &str) -> String {
    input.nfd().filter(|ch| !is_combining_mark(*ch)).collect()
}

pub fn search_files(index: &FileIndex, query: &str, limit: Option<usize>) -> Vec<SearchHit> {
    let max_results = limit.unwrap_or(DEFAULT_SEARCH_LIMIT);
    if max_results == 0 {
        return Vec::new();
    }

    let trimmed = query.trim();
    if trimmed.is_empty() {
        return index
            .files()
            .take(max_results)
            .map(|entry| SearchHit {
                path: entry.path.clone(),
                name: entry.name.clone(),
                score: 0,
            })
            .collect();
    }

    let folded_query = fold_accents(trimmed);
    let pattern = Pattern::parse(&folded_query, CaseMatching::Ignore, Normalization::Smart);
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let mut path_buf = Vec::new();
    let mut name_buf = Vec::new();

    let mut hits = Vec::new();

    for entry in index.files() {
        let folded_path = fold_accents(&entry.path);
        path_buf.clear();
        let Some(path_score) =
            pattern.score(Utf32Str::new(&folded_path, &mut path_buf), &mut matcher)
        else {
            continue;
        };

        let folded_name = fold_accents(&entry.name);
        name_buf.clear();
        let name_score = pattern
            .score(Utf32Str::new(&folded_name, &mut name_buf), &mut matcher)
            .unwrap_or(0);

        // Favor filename matches and shorter, shallower paths so concise root files
        // like README.md consistently rank ahead of long nested identifiers.
        let depth = entry.path.bytes().filter(|&b| b == b'/').count() as u32;
        let compactness_bonus = 64u32.saturating_sub(folded_name.chars().count() as u32);
        let root_bonus = if depth == 0 { 32 } else { 0 };
        let combined_score = path_score
            .saturating_add(name_score)
            .saturating_add(compactness_bonus)
            .saturating_add(root_bonus);

        hits.push(SearchHit {
            path: entry.path.clone(),
            name: entry.name.clone(),
            score: combined_score,
        });
    }

    hits.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.path.len().cmp(&b.path.len()))
            .then_with(|| a.path.cmp(&b.path))
    });
    hits.truncate(max_results);
    hits
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::build_file_index;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn ranks_readme_first_for_rdm_query() {
        let dir = TempDir::new().expect("tempdir");
        fs::create_dir_all(dir.path().join("docs/roadmap")).unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("README.md"), "# Harness Studio\n").unwrap();
        fs::write(dir.path().join("docs/roadmap/index.md"), "# Roadmap\n").unwrap();
        fs::write(dir.path().join("src/random_data_model.ts"), "export {};\n").unwrap();
        fs::write(dir.path().join("src/lib.rs"), "pub fn init() {}\n").unwrap();

        let index = build_file_index(dir.path()).expect("build index");
        let hits = search_files(&index, "rdm", None);

        assert!(!hits.is_empty(), "expected at least one match for 'rdm'");
        assert_eq!(hits[0].path, "README.md");
    }

    #[test]
    fn matches_accented_path_with_ascii_query() {
        let dir = TempDir::new().expect("tempdir");
        let nested = dir.path().join("Relatórios de planejamento");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("ação.md"), "# Ação\n").unwrap();
        fs::write(dir.path().join("README.md"), "# Readme\n").unwrap();

        let index = build_file_index(dir.path()).expect("build index");
        let hits = search_files(&index, "acao", None);

        assert!(!hits.is_empty(), "expected 'acao' to find accented path");
        assert_eq!(hits[0].path, "Relatórios de planejamento/ação.md");
        assert_eq!(hits[0].name, "ação.md");
    }

    #[test]
    fn empty_query_returns_bounded_sorted_results() {
        let dir = TempDir::new().expect("tempdir");
        for name in ["e.txt", "b.txt", "d.txt", "a.txt", "c.txt"] {
            fs::write(dir.path().join(name), name).unwrap();
        }

        let index = build_file_index(dir.path()).expect("build index");
        let hits = search_files(&index, "   ", Some(3));

        let paths: Vec<&str> = hits.iter().map(|h| h.path.as_str()).collect();
        assert_eq!(paths, vec!["a.txt", "b.txt", "c.txt"]);
    }
}
