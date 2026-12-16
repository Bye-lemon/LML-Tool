//! 明文源需要的信任声明：把「地址」和「这个地址需要的例外」当成一件事一起写。
//!
//! 文件层入口 [`apply_file`]，环境变量层入口 [`env_names`] 与 [`env_value`]。
//! 目前只有 pip 需要：http 索引的主机必须同时进入 `trusted-host`，否则 pip 只警告
//! 「not a trusted or secure host」并当作没有该源（实测 pip 26.1.2）。uv 0.11.16 实测
//! 普通 http 索引直接可用；`--allow-insecure-host` / `UV_INSECURE_HOST` 只关闭 TLS
//! 证书校验（帮助文本原文：hosts in this list will not be verified against the
//! system's certificate store），所以这里不为 uv 写任何配置。
//!
//! 规则（三个函数共用）：
//! - 新地址是 `http://host[:port]`：该主机进入列表（去重、保序，其他条目保留）。
//! - 新地址是 `https://host`：删掉该主机。
//! - 换源时旧地址（`previous_index`）的主机与新主机不同，一并删掉。
//! - 列表为空：文件层删键，环境变量层返回 `None`（删除该变量）。
//! - 带端口按 `host:port` 记，默认端口（http 80 / https 443）不写端口；文件层与环境变量层同一套记号。

use reqwest::Url;

const PIP: &str = "pip";
const PIP_TRUSTED_HOST: &str = "PIP_TRUSTED_HOST";
const TRUSTED_HOST: &str = "trusted-host";

/// 文件层：`body` 是已写入新地址后的整份配置，返回补齐/清理信任声明后的内容。
/// `previous_index` 是该来源写入前的地址，用来清掉换源后不再需要的旧主机。
/// 没有对应信任配置的软件源（uv、npm 等）原样返回。
pub(crate) fn apply_file(
    id: &str,
    body: &str,
    value: &str,
    previous_index: Option<&str>,
) -> Result<String, String> {
    if id != PIP {
        return Ok(body.to_string());
    }
    let Some(entries) = next_entries(value, ini_entries(body).as_deref(), previous_index) else {
        return Ok(body.to_string());
    };
    Ok(rewrite_ini(body, &entries))
}

/// 环境变量层：除地址变量外，还需要一起写入的变量名。
pub(crate) fn env_names(id: &str) -> &'static [&'static str] {
    if id == PIP {
        &[PIP_TRUSTED_HOST]
    } else {
        &[]
    }
}

/// 环境变量层：算出 `name` 的新值；`None` 表示删除该变量。
/// `previous_index` 是本来源地址变量的旧值，用来清掉换源后不再需要的旧主机。
/// 不由本模块管理的变量、无法解析的地址都保持原值，不做破坏性改动。
pub(crate) fn env_value(
    id: &str,
    value: &str,
    name: &str,
    existing: Option<&str>,
    previous_index: Option<&str>,
) -> Option<String> {
    if id != PIP || !name.eq_ignore_ascii_case(PIP_TRUSTED_HOST) {
        return existing.map(str::to_string);
    }
    let Some(entries) = next_entries(value, existing, previous_index) else {
        return existing.map(str::to_string);
    };
    if entries.is_empty() {
        None
    } else {
        Some(entries.join(" "))
    }
}

/// 一次地址变更后应有的信任主机列表；地址不是可解析的 http(s) 时返回 `None`（不改动）。
fn next_entries(
    value: &str,
    existing: Option<&str>,
    previous_index: Option<&str>,
) -> Option<Vec<String>> {
    let next = Origin::parse(value)?;
    let previous = previous_index.and_then(Origin::parse);
    let mut entries = split_entries(existing);
    if let Some(previous) = previous {
        if !same(&previous.key, &next.key) {
            entries.retain(|entry| !same(entry, &previous.key));
        }
    }
    if next.secure {
        entries.retain(|entry| !same(entry, &next.key));
    } else if !entries.iter().any(|entry| same(entry, &next.key)) {
        entries.push(next.key);
    }
    Some(entries)
}

/// 地址里与信任声明有关的部分：协议是否安全，以及 `host[:port]` 记号。
struct Origin {
    secure: bool,
    key: String,
}

impl Origin {
    fn parse(value: &str) -> Option<Self> {
        let url = Url::parse(value.trim()).ok()?;
        let secure = match url.scheme() {
            "http" => false,
            "https" => true,
            _ => return None,
        };
        let host = url.host_str()?.to_ascii_lowercase();
        // url 会把默认端口归一化掉，所以这里只需补显式端口。
        let key = match url.port() {
            Some(port) => format!("{host}:{port}"),
            None => host,
        };
        Some(Self { secure, key })
    }
}

fn same(left: &str, right: &str) -> bool {
    left.eq_ignore_ascii_case(right)
}

/// 空格（或逗号）分隔的信任主机列表；保序并按主机去重。
fn split_entries(existing: Option<&str>) -> Vec<String> {
    let mut entries: Vec<String> = Vec::new();
    if let Some(existing) = existing {
        for entry in existing.split(|c: char| c.is_whitespace() || c == ',') {
            let entry = entry.trim();
            if entry.is_empty() || entries.iter().any(|seen| same(seen, entry)) {
                continue;
            }
            entries.push(entry.to_string());
        }
    }
    entries
}

/// pip.ini 中 `[global] trusted-host` 的当前值；多行按空格合并，空则 `None`。
fn ini_entries(body: &str) -> Option<String> {
    let mut section = String::new();
    let mut values: Vec<&str> = Vec::new();
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            section = trimmed[1..trimmed.len() - 1].trim().to_string();
            continue;
        }
        if trimmed.starts_with(['#', ';']) || !section.eq_ignore_ascii_case("global") {
            continue;
        }
        if let Some((name, content)) = split_key(trimmed) {
            if name.trim().eq_ignore_ascii_case(TRUSTED_HOST) {
                values.push(content.trim());
            }
        }
    }
    (!values.is_empty()).then(|| values.join(" "))
}

fn split_key(line: &str) -> Option<(&str, &str)> {
    match (line.find('='), line.find(':')) {
        (Some(equal), Some(colon)) if colon < equal => Some((&line[..colon], &line[colon + 1..])),
        (Some(equal), _) => Some((&line[..equal], &line[equal + 1..])),
        (None, Some(colon)) => Some((&line[..colon], &line[colon + 1..])),
        (None, None) => None,
    }
}

/// 只改写 `[global] trusted-host` 这一处：按行替换/删除，保持换行风格、其余键与注释原样。
fn rewrite_ini(body: &str, entries: &[String]) -> String {
    let newline = if body.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing = body.ends_with('\n') || body.is_empty();
    let mut section = String::new();
    let mut global_start: Option<usize> = None;
    let mut written = false;
    let mut lines: Vec<String> = Vec::new();
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            section = trimmed[1..trimmed.len() - 1].trim().to_string();
            if section.eq_ignore_ascii_case("global") {
                global_start.get_or_insert(lines.len());
            }
            lines.push(line.to_string());
            continue;
        }
        if !section.eq_ignore_ascii_case("global") || trimmed.starts_with(['#', ';']) {
            lines.push(line.to_string());
            continue;
        }
        let is_key = split_key(trimmed)
            .is_some_and(|(name, _)| name.trim().eq_ignore_ascii_case(TRUSTED_HOST));
        if !is_key {
            lines.push(line.to_string());
            continue;
        }
        if written || entries.is_empty() {
            continue; // 重复声明合并成一条；列表为空则删除该键。
        }
        lines.push(format!("{TRUSTED_HOST} = {}", entries.join(" ")));
        written = true;
    }
    if !written && !entries.is_empty() {
        let value = format!("{TRUSTED_HOST} = {}", entries.join(" "));
        match global_start {
            Some(start) => lines.insert(start + 1, value),
            None => lines.extend(["[global]".to_string(), value]),
        }
    }
    if lines.is_empty() {
        return String::new();
    }
    let text = lines.join(newline);
    if trailing {
        format!("{text}{newline}")
    } else {
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(body: &str, value: &str, previous: Option<&str>) -> String {
        apply_file("pip", body, value, previous).unwrap()
    }

    #[test]
    fn http_index_adds_trusted_host_next_to_the_address() {
        let body = "[global]\nindex-url=http://10.0.0.5:8080/simple\n";
        assert_eq!(
            file(body, "http://10.0.0.5:8080/simple", None),
            "[global]\ntrusted-host = 10.0.0.5:8080\nindex-url=http://10.0.0.5:8080/simple\n"
        );
    }

    #[test]
    fn existing_trusted_hosts_are_kept_and_only_the_new_one_is_added() {
        let body =
            "[global]\ntrusted-host = pypi.example.com\nindex-url=http://10.0.0.5:8080/simple\n";
        assert_eq!(
            file(body, "http://10.0.0.5:8080/simple", None),
            "[global]\ntrusted-host = pypi.example.com 10.0.0.5:8080\nindex-url=http://10.0.0.5:8080/simple\n"
        );
    }

    #[test]
    fn switching_to_https_removes_the_new_and_previous_hosts() {
        let body = "[global]\ntrusted-host = 10.0.0.5:8080 pypi.example.com\nindex-url=https://pypi.org/simple/\n";
        assert_eq!(
            file(
                body,
                "https://pypi.org/simple/",
                Some("http://10.0.0.5:8080/simple")
            ),
            "[global]\ntrusted-host = pypi.example.com\nindex-url=https://pypi.org/simple/\n"
        );
    }

    #[test]
    fn empty_list_deletes_the_key_but_keeps_the_rest_of_the_file() {
        let body = "[global]\ntrusted-host = 10.0.0.5:8080\nindex-url=https://pypi.org/simple/\n";
        assert_eq!(
            file(
                body,
                "https://pypi.org/simple/",
                Some("http://10.0.0.5:8080/simple")
            ),
            "[global]\nindex-url=https://pypi.org/simple/\n"
        );
    }

    #[test]
    fn host_with_explicit_port_keeps_the_port_and_default_ports_are_dropped() {
        let body = "[global]\nindex-url=http://10.0.0.5:8080/simple\n";
        assert_eq!(
            file(body, "http://10.0.0.5:8080/simple", None),
            "[global]\ntrusted-host = 10.0.0.5:8080\nindex-url=http://10.0.0.5:8080/simple\n"
        );
        let body = "[global]\nindex-url=http://mirror.local:80/simple\n";
        assert_eq!(
            file(body, "http://mirror.local:80/simple", None),
            "[global]\ntrusted-host = mirror.local\nindex-url=http://mirror.local:80/simple\n"
        );
    }

    #[test]
    fn duplicate_entries_and_duplicate_key_lines_are_merged() {
        let body = "[global]\ntrusted-host = 10.0.0.5:8080  10.0.0.5:8080 other.example\nindex-url=http://10.0.0.5:8080/simple\n";
        assert_eq!(
            file(body, "http://10.0.0.5:8080/simple", None),
            "[global]\ntrusted-host = 10.0.0.5:8080 other.example\nindex-url=http://10.0.0.5:8080/simple\n"
        );
        let body = "[global]\ntrusted-host = a.example\ntrusted-host = b.example\nindex-url=http://10.0.0.5/simple\n";
        assert_eq!(
            file(body, "http://10.0.0.5/simple", None),
            "[global]\ntrusted-host = a.example b.example 10.0.0.5\nindex-url=http://10.0.0.5/simple\n"
        );
        // 同一主机重复出现时合并成一条；切回 https 且知道旧地址后整键删除。
        let body = "[global]\ntrusted-host = 10.0.0.5:8080 10.0.0.5:8080\nindex-url=https://pypi.org/simple/\n";
        assert_eq!(
            file(
                body,
                "https://pypi.org/simple/",
                Some("http://10.0.0.5:8080/simple")
            ),
            "[global]\nindex-url=https://pypi.org/simple/\n"
        );
    }

    #[test]
    fn crlf_files_keep_their_newline_style() {
        let body = "[global]\r\nindex-url=http://10.0.0.5:8080/simple\r\n";
        assert_eq!(
            file(body, "http://10.0.0.5:8080/simple", None),
            "[global]\r\ntrusted-host = 10.0.0.5:8080\r\nindex-url=http://10.0.0.5:8080/simple\r\n"
        );
        let body =
            "[global]\r\ntrusted-host = old.example\r\nindex-url=https://pypi.org/simple/\r\n";
        assert_eq!(
            file(body, "https://pypi.org/simple/", None),
            "[global]\r\ntrusted-host = old.example\r\nindex-url=https://pypi.org/simple/\r\n"
        );
    }

    #[test]
    fn missing_global_section_is_created_for_an_http_index() {
        assert_eq!(
            file("", "http://10.0.0.5/simple", None),
            "[global]\ntrusted-host = 10.0.0.5\n"
        );
    }

    #[test]
    fn sources_without_a_trust_layer_are_left_untouched() {
        let body = "[global]\nindex-url=http://10.0.0.5:8080/simple\n";
        assert_eq!(
            apply_file("uv", body, "http://10.0.0.5:8080/simple", None).unwrap(),
            body
        );
        assert_eq!(
            apply_file("npm", body, "http://10.0.0.5:8080/simple", None).unwrap(),
            body
        );
        // 无法解析的地址不做任何改动，避免破坏手写配置。
        assert_eq!(file(body, "not a url", None), body);
    }

    #[test]
    fn only_pip_declares_an_environment_layer() {
        assert_eq!(env_names("pip"), &["PIP_TRUSTED_HOST"]);
        assert!(env_names("uv").is_empty());
        assert!(env_names("npm").is_empty());
    }

    #[test]
    fn environment_value_adds_keeps_and_dedupes_entries() {
        let value = "http://10.0.0.5:8080/simple";
        assert_eq!(
            env_value("pip", value, "PIP_TRUSTED_HOST", None, None),
            Some("10.0.0.5:8080".to_string())
        );
        assert_eq!(
            env_value(
                "pip",
                value,
                "PIP_TRUSTED_HOST",
                Some("pypi.example.com"),
                None
            ),
            Some("pypi.example.com 10.0.0.5:8080".to_string())
        );
        assert_eq!(
            env_value(
                "pip",
                value,
                "pip_trusted_host",
                Some("10.0.0.5:8080  10.0.0.5:8080"),
                Some("http://10.0.0.5:8080/simple")
            ),
            Some("10.0.0.5:8080".to_string())
        );
    }

    #[test]
    fn environment_value_drops_the_previous_host_when_the_source_changes() {
        assert_eq!(
            env_value(
                "pip",
                "http://10.0.0.6:8080/simple",
                "PIP_TRUSTED_HOST",
                Some("a.example 10.0.0.5:8080"),
                Some("http://a.example/simple")
            ),
            Some("10.0.0.5:8080 10.0.0.6:8080".to_string())
        );
    }

    #[test]
    fn environment_value_is_deleted_when_nothing_needs_trust() {
        assert_eq!(
            env_value(
                "pip",
                "https://pypi.org/simple/",
                "PIP_TRUSTED_HOST",
                Some("10.0.0.5:8080"),
                Some("http://10.0.0.5:8080/simple")
            ),
            None
        );
        assert_eq!(
            env_value(
                "pip",
                "https://pypi.org/simple/",
                "PIP_TRUSTED_HOST",
                Some("pypi.org"),
                None
            ),
            None
        );
        // 与本次地址无关的变量和不归本模块管理的源保持原值。
        assert_eq!(
            env_value(
                "pip",
                "http://10.0.0.5/simple",
                "PIP_INDEX_URL",
                Some("x"),
                None
            ),
            Some("x".to_string())
        );
        assert_eq!(
            env_value(
                "uv",
                "http://10.0.0.5/simple",
                "PIP_TRUSTED_HOST",
                Some("x"),
                None
            ),
            Some("x".to_string())
        );
    }
}
