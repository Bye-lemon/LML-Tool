//! Deterministic output rules. Replacement output is never fed back into matching.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct Replacement {
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub executable: Option<String>,
    #[serde(default)]
    pub word_boundary: bool,
}

impl Replacement {
    pub fn validate(&self) -> Result<(), String> {
        if self.from.trim().is_empty()
            || self.to.trim().is_empty()
            || self.from.chars().count() > 80
            || self.to.chars().count() > 80
            || self
                .from
                .chars()
                .chain(self.to.chars())
                .any(char::is_control)
        {
            return Err("替换词必须为 1–80 字，不能包含控制字符".into());
        }
        if let Some(executable) = &self.executable {
            if executable.trim().is_empty()
                || executable != executable.trim()
                || executable.len() > 260
                || executable.contains(['/', '\\', '\0'])
            {
                return Err("替换范围使用进程文件名，留空表示全部应用".into());
            }
        }
        Ok(())
    }
}

fn word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

pub fn replace(text: &str, executable: &str, rules: &[Replacement]) -> String {
    let mut rules: Vec<_> = rules
        .iter()
        .filter(|r| {
            r.executable
                .as_deref()
                .is_none_or(|e| e.eq_ignore_ascii_case(executable))
        })
        .collect();
    rules.sort_by_key(|rule| std::cmp::Reverse(rule.from.chars().count()));
    let mut output = String::with_capacity(text.len());
    let mut offset = 0;
    while offset < text.len() {
        let tail = &text[offset..];
        let matching = rules.iter().find(|rule| {
            let Some(candidate) = tail.get(..rule.from.len()) else {
                return false;
            };
            if !candidate.eq_ignore_ascii_case(&rule.from) {
                return false;
            }
            !rule.word_boundary
                || (text[..offset].chars().next_back().is_none_or(|c| !word(c))
                    && tail[rule.from.len()..]
                        .chars()
                        .next()
                        .is_none_or(|c| !word(c)))
        });
        if let Some(rule) = matching {
            output.push_str(&rule.to);
            offset += rule.from.len();
        } else {
            let c = tail.chars().next().unwrap();
            output.push(c);
            offset += c.len_utf8();
        }
    }
    output
}

// Preserve ASCII numeric sequences, allowing comma thousands separators only.
// This intentionally does not claim to validate arbitrary Chinese number semantics.
fn numbers(text: &str) -> Vec<String> {
    let chars: Vec<_> = text.chars().collect();
    let mut values = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let sign = matches!(chars[i], '-' | '+')
            && chars.get(i + 1).is_some_and(char::is_ascii_digit)
            && (i == 0 || !chars[i - 1].is_ascii_digit());
        if !chars[i].is_ascii_digit() && !sign {
            i += 1;
            continue;
        }
        let mut value = String::new();
        if sign {
            value.push(chars[i]);
            i += 1;
        }
        while i < chars.len() {
            if chars[i].is_ascii_digit()
                || (chars[i] == '.' && chars.get(i + 1).is_some_and(char::is_ascii_digit))
            {
                value.push(chars[i]);
                i += 1;
            } else if chars[i] == ','
                && chars
                    .get(i + 1..i + 4)
                    .is_some_and(|group| group.iter().all(char::is_ascii_digit))
                && chars.get(i + 4).is_none_or(|c| !c.is_ascii_digit())
            {
                i += 1;
            } else {
                break;
            }
        }
        values.push(value);
    }
    values
}

fn urls(text: &str) -> Vec<String> {
    let mut values = Vec::new();
    let mut rest = text;
    while let Some(start) = rest
        .find("http://")
        .into_iter()
        .chain(rest.find("https://"))
        .min()
    {
        rest = &rest[start..];
        let end = rest
            .find(|c: char| c.is_whitespace() || "，。！？、\"<>（）".contains(c))
            .unwrap_or(rest.len());
        let value = rest[..end].trim_end_matches(['.', ',', '!', '?', ')']);
        values.push(value.to_owned());
        rest = &rest[end..];
    }
    values
}

pub fn protect(original: &str, output: &str) -> Result<(), String> {
    if numbers(original) != numbers(output) {
        return Err("整理改变了数字，已保留原转写".into());
    }
    if urls(original) != urls(output) {
        return Err("整理改变了网址，已保留原转写".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rule(from: &str, to: &str) -> Replacement {
        Replacement {
            from: from.into(),
            to: to.into(),
            executable: None,
            word_boundary: false,
        }
    }
    #[test]
    fn longest_non_cascading_unicode_and_application_scope() {
        let rules = vec![
            rule("语音", "声音"),
            rule("语音输入", "听写"),
            rule("听写", "不应再次替换"),
            Replacement {
                executable: Some("Code.exe".into()),
                ..rule("涛里", "Tauri")
            },
        ];
        assert_eq!(replace("语音输入和涛里", "code.EXE", &rules), "听写和Tauri");
        assert_eq!(
            replace("语音输入和涛里", "notepad.exe", &rules),
            "听写和涛里"
        );
    }
    #[test]
    fn boundaries_do_not_replace_identifier_substrings() {
        let rules = [Replacement {
            word_boundary: true,
            ..rule("API", "接口")
        }];
        assert_eq!(
            replace("api APIKey foo_API", "", &rules),
            "接口 APIKey foo_API"
        );
    }
    #[test]
    fn protects_amounts_dates_urls_and_allows_thousands_formatting() {
        assert!(protect("预算123元", "预算132元。").is_err());
        assert!(protect("余额-123元", "余额123元").is_err());
        assert!(protect("2026-10-11", "2026-11-10").is_err());
        assert!(protect("金额1,234.50", "金额1234.50。").is_ok());
        assert!(protect("https://example.com/a", "https://example.com/b").is_err());
        assert!(protect("访问 https://example.com/a", "访问 https://example.com/a。").is_ok());
        assert!(protect("没有数字", "添加123").is_err());
    }
}
