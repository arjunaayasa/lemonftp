use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IgnoreFilter {
    pub patterns: Vec<String>,
}

impl Default for IgnoreFilter {
    fn default() -> Self {
        Self {
            patterns: vec![
                ".git".to_string(),
                "node_modules".to_string(),
                ".DS_Store".to_string(),
                "Thumbs.db".to_string(),
                "*.tmp".to_string(),
            ],
        }
    }
}

impl IgnoreFilter {
    pub fn new(patterns: Vec<String>) -> Self {
        let cleaned = patterns
            .into_iter()
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect();
        Self { patterns: cleaned }
    }

    pub fn should_ignore(&self, entry_name: &str) -> bool {
        self.patterns
            .iter()
            .any(|pattern| glob_matches(pattern, entry_name))
    }
}

fn glob_matches(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_lowercase().chars().collect();
    let t: Vec<char> = text.to_lowercase().chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx = 0usize;

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(si) = star_idx {
            pi = si + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }

    pi == p.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_exact_and_wildcard_patterns() {
        let filter = IgnoreFilter::default();
        assert!(filter.should_ignore(".git"));
        assert!(filter.should_ignore("node_modules"));
        assert!(filter.should_ignore("upload.TMP"));
        assert!(!filter.should_ignore("index.html"));
        assert!(!filter.should_ignore("README.md"));
    }
}
