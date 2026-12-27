//! PATH 条目解析与规范化（path_env / path_governance 共用）。

pub(crate) fn normalize_path_key(path: &str) -> String {
    let mut s = path.replace('/', "\\");
    while s.ends_with('\\') && s.len() > 3 {
        s.pop();
    }
    s.to_lowercase()
}

pub(crate) fn paths_same(a: &str, b: &str) -> bool {
    normalize_path_key(a) == normalize_path_key(b)
}

pub(crate) fn path_entries(raw: &str) -> Vec<String> {
    raw.split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// 展开 `%VAR%` 形式的环境变量（Windows PATH 常见）。
pub(crate) fn expand_path_entry(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        if let Some(end) = after.find('%') {
            let var = &after[..end];
            if !var.is_empty() {
                if let Ok(val) = std::env::var(var) {
                    out.push_str(&val);
                } else {
                    out.push('%');
                    out.push_str(var);
                    out.push('%');
                }
            } else {
                out.push('%');
            }
            rest = &after[end + 1..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

pub(crate) fn path_entry_exists(raw: &str) -> (String, bool) {
    let expanded = expand_path_entry(raw);
    let exists = std::path::Path::new(&expanded).is_dir();
    (expanded, exists)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_trailing_slash() {
        assert_eq!(normalize_path_key("C:\\foo\\bar\\"), "c:\\foo\\bar");
    }

    #[test]
    fn expand_percent_var() {
        std::env::set_var("LML_PATH_TEST_VAR", "C:\\expanded");
        assert_eq!(
            expand_path_entry("%LML_PATH_TEST_VAR%\\bin"),
            "C:\\expanded\\bin"
        );
    }

    #[test]
    fn expand_preserves_utf8_paths() {
        std::env::set_var("LML_PATH_UTF8_VAR", "C:\\Users\\张三");
        assert_eq!(
            expand_path_entry("%LML_PATH_UTF8_VAR%\\工具\\bin"),
            "C:\\Users\\张三\\工具\\bin"
        );
    }
}
