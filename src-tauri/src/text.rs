//! Unicode-safe display helpers. Limits are characters, never UTF-8 byte offsets.
pub fn truncate(value: &str, limit: usize) -> String {
    let mut chars = value.chars();
    let mut result: String = chars.by_ref().take(limit).collect();
    if chars.next().is_some() {
        result.push('…');
    }
    result
}

pub fn mask(value: &str, prefix: usize, suffix: usize) -> String {
    let count = value.chars().count();
    if count <= prefix + suffix + 1 {
        return "*".repeat(count);
    }
    format!(
        "{}…{}",
        value.chars().take(prefix).collect::<String>(),
        value.chars().skip(count - suffix).collect::<String>()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unicode_boundaries() {
        assert_eq!(truncate("中😀文", 2), "中😀…");
        assert_eq!(truncate("中文", 2), "中文");
        assert_eq!(truncate("", 0), "");
        assert_eq!(mask("密码测试中文😀abc", 3, 2), "密码测…bc");
        assert_eq!(mask("😀中文", 3, 2), "***");
    }
}
