//! Parse and edit package-manager configuration without changing unrelated keys.
use std::path::Path;

fn ini_value(body: &str, section: &str, key: &str) -> Option<String> {
    let mut current = "";
    let mut value = None;
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.starts_with(';') {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            current = &trimmed[1..trimmed.len() - 1];
            continue;
        }
        if current.eq_ignore_ascii_case(section) {
            if let Some((name, content)) = trimmed.split_once('=') {
                if name.trim().eq_ignore_ascii_case(key) {
                    value = Some(content.trim().to_string());
                }
            }
        }
    }
    value
}

/// nvm-windows 的 settings.txt 是 key: value 行，值本身可能含冒号（URL）。
pub(super) fn nvm_key_value(body: &str, key: &str) -> Option<String> {
    body.lines().find_map(|line| {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with(';') {
            return None;
        }
        let (name, value) = trimmed.split_once(':')?;
        if name.trim().eq_ignore_ascii_case(key) {
            let value = value.trim();
            (!value.is_empty()).then(|| value.to_string())
        } else {
            None
        }
    })
}

/// 只替换目标键，保留 root、path、proxy 等其余行与换行风格。
fn upsert_nvm_setting(body: &str, key: &str, value: &str) -> String {
    let newline = if body.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = body.lines().map(str::to_string).collect();
    let mut matched = false;
    for line in lines.iter_mut() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.starts_with(';') {
            continue;
        }
        if trimmed
            .split_once(':')
            .is_some_and(|(name, _)| name.trim().eq_ignore_ascii_case(key))
        {
            *line = format!("{key}: {value}");
            matched = true;
        }
    }
    if !matched {
        lines.push(format!("{key}: {value}"));
    }
    format!("{}{newline}", lines.join(newline))
}

pub(super) fn configured_value(id: &str, body: &str) -> Result<Option<String>, String> {
    if id == "npm" {
        return Ok(ini_value(body, "", "registry"));
    }
    if id == "pip" {
        return Ok(ini_value(body, "global", "index-url"));
    }
    if id == "nvm" {
        return Ok(nvm_key_value(body, "node_mirror"));
    }
    let value: toml::Value = toml::from_str(body).map_err(|e| format!("TOML 解析失败：{e}"))?;
    Ok(configured_toml_value(id, &value))
}

fn configured_toml_value(id: &str, value: &toml::Value) -> Option<String> {
    let selected = match id {
        "bun" => value
            .get("install")
            .and_then(|v| v.get("registry"))
            .and_then(|v| v.as_str().or_else(|| v.get("url").and_then(|v| v.as_str()))),
        "uv" => value
            .get("index")
            .and_then(|v| v.as_array())
            .and_then(|indexes| {
                indexes
                    .iter()
                    .find(|v| v.get("default").and_then(|v| v.as_bool()) == Some(true))
            })
            .and_then(|v| v.get("url"))
            .and_then(|v| v.as_str())
            .or_else(|| value.get("index-url").and_then(|v| v.as_str())),
        "cargo" => {
            let sources = value.get("source");
            let replacement = sources
                .and_then(|s| s.get("crates-io"))
                .and_then(|s| s.get("replace-with"))
                .and_then(|v| v.as_str());
            replacement
                .and_then(|name| sources.and_then(|s| s.get(name)))
                .and_then(|s| s.get("registry"))
                .and_then(|v| v.as_str())
                .or_else(|| {
                    value
                        .get("registries")
                        .and_then(|v| v.get("crates-io"))
                        .and_then(|v| v.get("index"))
                        .and_then(|v| v.as_str())
                })
        }
        _ => None,
    };
    selected.map(str::to_string)
}

pub(super) fn configured_file_value(
    id: &str,
    path: &Path,
    body: &str,
) -> Result<Option<String>, String> {
    if id == "uv"
        && path
            .file_name()
            .is_some_and(|name| name == "pyproject.toml")
    {
        let root: toml::Value = toml::from_str(body).map_err(|e| format!("TOML 解析失败：{e}"))?;
        Ok(root
            .get("tool")
            .and_then(|tool| tool.get("uv"))
            .and_then(|uv| configured_toml_value(id, uv)))
    } else {
        configured_value(id, body)
    }
}

fn upsert_ini(body: &str, section: &str, key: &str, value: &str) -> String {
    let newline = if body.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = body.lines().map(str::to_string).collect();
    let mut current = String::new();
    let mut matched = false;
    let mut section_start = if section.is_empty() { Some(0) } else { None };
    for (index, line) in lines.iter_mut().enumerate() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            current = trimmed[1..trimmed.len() - 1].into();
            if current.eq_ignore_ascii_case(section) {
                section_start = Some(index + 1);
            }
        } else if current.eq_ignore_ascii_case(section)
            && !trimmed.starts_with(['#', ';'])
            && trimmed
                .split_once('=')
                .is_some_and(|(name, _)| name.trim().eq_ignore_ascii_case(key))
        {
            *line = format!("{key}={value}");
            matched = true;
        }
    }
    if !matched {
        if let Some(index) = section_start {
            lines.insert(index, format!("{key}={value}"));
        } else {
            lines.extend([format!("[{section}]"), format!("{key}={value}")]);
        }
    }
    format!("{}{newline}", lines.join(newline))
}

pub(super) fn rewrite(id: &str, old: &str, value: &str) -> Result<String, String> {
    if id == "npm" {
        return Ok(upsert_ini(old, "", "registry", value));
    }
    if id == "pip" {
        return Ok(upsert_ini(old, "global", "index-url", value));
    }
    if id == "nvm" {
        return Ok(upsert_nvm_setting(old, "node_mirror", value));
    }
    let mut doc: toml_edit::DocumentMut = old
        .parse()
        .map_err(|e| format!("配置 TOML 无效，未修改：{e}"))?;
    match id {
        "bun" => {
            if doc
                .get("install")
                .and_then(|v| v.get("registry"))
                .is_some_and(|v| v.is_table() || v.is_inline_table())
            {
                return Err(
                    "Bun Registry 包含独立鉴权配置，请在配置文件中手动修改 URL，避免丢失凭据"
                        .into(),
                );
            }
            doc["install"]["registry"] = toml_edit::value(value);
        }
        "uv" => {
            let mut indexes = doc
                .get("index")
                .and_then(|v| v.as_array_of_tables())
                .cloned()
                .unwrap_or_default();
            if doc.get("index").is_some() && doc["index"].as_array_of_tables().is_none() {
                return Err("uv index 使用非标准数组表格式，请手动编辑".into());
            }
            if indexes
                .iter()
                .filter(|index| index.get("default").and_then(|v| v.as_bool()) == Some(true))
                .count()
                > 1
            {
                return Err("uv 存在多个默认索引，请先修正配置，不自动选择或合并".into());
            }
            let mut found = false;
            for index in indexes.iter_mut() {
                if index.get("default").and_then(|v| v.as_bool()) == Some(true) {
                    index["url"] = toml_edit::value(value);
                    found = true;
                }
            }
            if !found {
                let mut index = toml_edit::Table::new();
                index["name"] = toml_edit::value("lml-default");
                index["url"] = toml_edit::value(value);
                index["default"] = toml_edit::value(true);
                if indexes
                    .iter()
                    .any(|v| v.get("name").and_then(|v| v.as_str()) == Some("lml-default"))
                {
                    return Err("已有 lml-default 索引但不是默认索引，请先检查其用途".into());
                }
                indexes.push(index);
            }
            doc.remove("index-url");
            doc["index"] = toml_edit::Item::ArrayOfTables(indexes);
        }
        "cargo" => {
            if doc
                .get("source")
                .and_then(|v| v.get("crates-io"))
                .and_then(|v| v.get("replace-with"))
                .and_then(|v| v.as_str())
                .is_some_and(|name| name != "lml-workbench")
            {
                return Err(
                    "crates.io 已替换到其他源；请先查看现有替换关系，不自动覆盖企业或离线源".into(),
                );
            }
            if value == "sparse+https://index.crates.io/" {
                if let Some(item) = doc
                    .get_mut("source")
                    .and_then(|v| v.get_mut("crates-io"))
                    .and_then(|v| v.as_table_like_mut())
                {
                    item.remove("replace-with");
                }
                if let Some(item) = doc
                    .get_mut("registries")
                    .and_then(|v| v.get_mut("crates-io"))
                    .and_then(|v| v.as_table_like_mut())
                {
                    item.insert("index", toml_edit::value(value));
                }
            } else {
                doc["source"]["crates-io"]["replace-with"] = toml_edit::value("lml-workbench");
                doc["source"]["lml-workbench"]["registry"] = toml_edit::value(value);
            }
        }
        _ => return Err("该软件源不支持文件修改".into()),
    }
    Ok(doc.to_string())
}
