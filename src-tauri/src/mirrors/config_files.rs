//! 各生态镜像配置文件读写。

use std::fs;
use std::path::PathBuf;

use quick_xml::events::{BytesEnd, BytesStart, Event};
use quick_xml::Reader;
use quick_xml::Writer;

use super::backup::backup_file;
use super::dto::ApplyStepDto;
use crate::toolchain::write_user_npmrc_registry;

const LML_MAVEN_MIRROR_ID: &str = "lml-tool";
const LML_GRADLE_MARKER: &str = "// lml-tool managed mirror";
const LML_PIP_MARKER: &str = "; lml-tool managed";
const LML_BUNFIG_MARKER: &str = "# lml-tool managed";
const LML_UV_TOML_MARKER: &str = "# lml-tool managed";

pub fn user_npmrc_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".npmrc")
}

pub fn pip_ini_path() -> PathBuf {
    dirs::home_dir()
        .map(|h| {
            h.join("AppData")
                .join("Roaming")
                .join("pip")
                .join("pip.ini")
        })
        .unwrap_or_else(|| PathBuf::from("pip.ini"))
}

pub fn user_bunfig_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".bunfig.toml")
}

pub fn user_uv_toml_path() -> PathBuf {
    std::env::var("APPDATA")
        .map(PathBuf::from)
        .map(|p| p.join("uv").join("uv.toml"))
        .unwrap_or_else(|_| PathBuf::from("uv.toml"))
}

pub fn maven_settings_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".m2")
        .join("settings.xml")
}

pub fn gradle_init_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".gradle")
        .join("init.gradle")
}

pub fn cargo_config_path() -> PathBuf {
    cargo_home().join("config.toml")
}

pub fn cargo_home() -> PathBuf {
    if let Ok(home) = std::env::var("CARGO_HOME") {
        return PathBuf::from(home);
    }
    dirs::home_dir()
        .map(|h| h.join(".cargo"))
        .unwrap_or_else(|| PathBuf::from(".cargo"))
}

pub fn apply_npmrc_file(registry_url: &str, with_backup: bool) -> Result<ApplyStepDto, String> {
    let path = user_npmrc_path();
    if with_backup && path.is_file() {
        let _ = backup_file("npmrc", &path);
    }
    let written = write_user_npmrc_registry(registry_url)?;
    Ok(step_ok("file", "npmrc", &format!("已写入 {written}")))
}

pub fn apply_pip_ini(
    index_url: &str,
    trusted_host: Option<&str>,
    with_backup: bool,
) -> Result<ApplyStepDto, String> {
    let path = pip_ini_path();
    if with_backup && path.is_file() {
        let _ = backup_file("pip", &path);
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut body = if path.is_file() {
        fs::read_to_string(&path).map_err(|e| e.to_string())?
    } else {
        String::new()
    };
    if !body.contains(LML_PIP_MARKER) {
        if !body.is_empty() && !body.ends_with('\n') {
            body.push('\n');
        }
        body.push_str(&format!("{LML_PIP_MARKER}\n"));
    }
    body = upsert_ini_line(&body, "index-url", index_url);
    if let Some(host) = trusted_host {
        body = upsert_ini_line(&body, "trusted-host", host);
    }
    if !body.ends_with('\n') {
        body.push('\n');
    }
    fs::write(&path, body).map_err(|e| e.to_string())?;
    Ok(step_ok(
        "file",
        "pip.ini",
        &format!("已写入 {}", path.display()),
    ))
}

pub fn apply_bunfig(registry_url: &str, with_backup: bool) -> Result<ApplyStepDto, String> {
    let path = user_bunfig_path();
    if with_backup && path.is_file() {
        let _ = backup_file("bunfig", &path);
    }
    let body = if path.is_file() {
        let existing = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        upsert_bunfig_registry(&existing, registry_url)
    } else {
        format!("{LML_BUNFIG_MARKER}\n[install]\nregistry = \"{registry_url}\"\n")
    };
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, body).map_err(|e| e.to_string())?;
    Ok(step_ok(
        "file",
        "bunfig.toml",
        &format!("已写入 {}", path.display()),
    ))
}

fn upsert_bunfig_registry(existing: &str, registry_url: &str) -> String {
    let mut lines: Vec<String> = existing.lines().map(str::to_string).collect();
    if !existing.contains(LML_BUNFIG_MARKER) {
        if !existing.is_empty() && !existing.ends_with('\n') {
            lines.push(String::new());
        }
        lines.push(LML_BUNFIG_MARKER.to_string());
    }
    let mut in_install = false;
    let mut found_registry = false;
    for line in &mut lines {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            in_install = trimmed.eq_ignore_ascii_case("[install]");
            continue;
        }
        if in_install && trimmed.starts_with("registry") {
            *line = format!("registry = \"{registry_url}\"");
            found_registry = true;
        }
    }
    if !found_registry {
        if !lines
            .iter()
            .any(|l| l.trim().eq_ignore_ascii_case("[install]"))
        {
            lines.push("[install]".to_string());
        }
        lines.push(format!("registry = \"{registry_url}\""));
    }
    let mut body = lines.join("\n");
    if !body.ends_with('\n') {
        body.push('\n');
    }
    body
}

pub fn apply_uv_toml(index_url: &str, with_backup: bool) -> Result<ApplyStepDto, String> {
    let path = user_uv_toml_path();
    if with_backup && path.is_file() {
        let _ = backup_file("uv", &path);
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = if path.is_file() {
        let existing = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        upsert_uv_toml_index(&existing, index_url)
    } else {
        format!("{LML_UV_TOML_MARKER}\nindex-url = \"{index_url}\"\n")
    };
    fs::write(&path, body).map_err(|e| e.to_string())?;
    Ok(step_ok(
        "file",
        "uv.toml",
        &format!("已写入 {}", path.display()),
    ))
}

fn upsert_uv_toml_index(existing: &str, index_url: &str) -> String {
    let mut lines: Vec<String> = existing.lines().map(str::to_string).collect();
    if !existing.contains(LML_UV_TOML_MARKER) {
        if !existing.is_empty() && !existing.ends_with('\n') {
            lines.push(String::new());
        }
        lines.push(LML_UV_TOML_MARKER.to_string());
    }
    let keys = ["index-url", "default-index", "index_url", "default_index"];
    let new_line = format!("index-url = \"{index_url}\"");
    let mut found = false;
    for line in &mut lines {
        let trimmed = line.trim();
        if keys.iter().any(|k| trimmed.starts_with(&format!("{k} ="))) {
            *line = new_line.clone();
            found = true;
            break;
        }
    }
    if !found {
        lines.push(new_line);
    }
    let mut body = lines.join("\n");
    if !body.ends_with('\n') {
        body.push('\n');
    }
    body
}

fn upsert_ini_line(content: &str, key: &str, value: &str) -> String {
    let mut lines: Vec<String> = content.lines().map(str::to_string).collect();
    let prefix = format!("{key} =");
    let new_line = format!("{key} = {value}");
    let mut found = false;
    for line in &mut lines {
        if line
            .trim_start()
            .to_lowercase()
            .starts_with(&prefix.to_lowercase())
        {
            *line = new_line.clone();
            found = true;
            break;
        }
    }
    if !found {
        lines.push(new_line);
    }
    lines.join("\n")
}

pub fn apply_maven_mirror(mirror_url: &str, with_backup: bool) -> Result<ApplyStepDto, String> {
    let path = maven_settings_path();
    if with_backup && path.is_file() {
        backup_file("maven", &path)?;
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let xml = if path.is_file() {
        fs::read_to_string(&path).map_err(|e| e.to_string())?
    } else {
        r#"<?xml version="1.0" encoding="UTF-8"?>
<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0"
          xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
          xsi:schemaLocation="http://maven.apache.org/SETTINGS/1.0.0 https://maven.apache.org/xsd/settings-1.0.0.xsd">
</settings>"#
            .to_string()
    };

    let updated = upsert_maven_mirror(&xml, mirror_url)?;
    fs::write(&path, updated).map_err(|e| e.to_string())?;
    Ok(step_ok(
        "file",
        "maven settings.xml",
        &format!("已更新 mirror id={LML_MAVEN_MIRROR_ID}"),
    ))
}

pub(crate) fn upsert_maven_mirror(xml: &str, mirror_url: &str) -> Result<String, String> {
    let mut reader = Reader::from_str(xml);
    // GeneralRef splits text events; preserve spaces around entity references.
    let mut writer = Writer::new(Vec::new());
    let mut buf = Vec::new();
    let mut skip_until_mirror_end = false;
    let mut wrote_mirrors_section = false;
    let mut inserted_mirror = false;
    let mut depth: u32 = 0;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                if name == "mirror" && is_lml_mirror_start(&e) {
                    skip_until_mirror_end = true;
                    write_lml_mirror(&mut writer, mirror_url)?;
                    inserted_mirror = true;
                    depth = 1;
                    buf.clear();
                    continue;
                }
                if skip_until_mirror_end {
                    if name == "mirror" {
                        depth += 1;
                    }
                    buf.clear();
                    continue;
                }
                if name == "mirrors" {
                    wrote_mirrors_section = true;
                    writer
                        .write_event(Event::Start(e.clone()))
                        .map_err(xml_write_err)?;
                    write_lml_mirror(&mut writer, mirror_url)?;
                    inserted_mirror = true;
                    buf.clear();
                    continue;
                }
                writer.write_event(Event::Start(e)).map_err(xml_write_err)?;
            }
            Ok(Event::End(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                if skip_until_mirror_end {
                    if name == "mirror" {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            skip_until_mirror_end = false;
                        }
                    }
                    buf.clear();
                    continue;
                }
                writer.write_event(Event::End(e)).map_err(xml_write_err)?;
            }
            Ok(Event::Empty(e)) => {
                if skip_until_mirror_end {
                    buf.clear();
                    continue;
                }
                writer.write_event(Event::Empty(e)).map_err(xml_write_err)?;
            }
            Ok(Event::Text(e)) => {
                if skip_until_mirror_end {
                    buf.clear();
                    continue;
                }
                writer.write_event(Event::Text(e)).map_err(xml_write_err)?;
            }
            Ok(Event::CData(e)) => {
                if !skip_until_mirror_end {
                    writer.write_event(Event::CData(e)).map_err(xml_write_err)?;
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if !skip_until_mirror_end {
                    writer
                        .write_event(Event::GeneralRef(e))
                        .map_err(xml_write_err)?;
                }
            }
            Ok(Event::Decl(e)) => writer.write_event(Event::Decl(e)).map_err(xml_write_err)?,
            Ok(Event::PI(e)) => writer.write_event(Event::PI(e)).map_err(xml_write_err)?,
            Ok(Event::DocType(e)) => writer
                .write_event(Event::DocType(e))
                .map_err(xml_write_err)?,
            Ok(Event::Comment(e)) => {
                if !skip_until_mirror_end {
                    writer
                        .write_event(Event::Comment(e))
                        .map_err(xml_write_err)?;
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("解析 Maven settings.xml 失败: {e}")),
        }
        buf.clear();
    }

    if !inserted_mirror && !wrote_mirrors_section {
        writer
            .write_event(Event::Start(BytesStart::new("mirrors")))
            .map_err(xml_write_err)?;
        write_lml_mirror(&mut writer, mirror_url)?;
        writer
            .write_event(Event::End(BytesEnd::new("mirrors")))
            .map_err(xml_write_err)?;
    }

    let bytes = writer.into_inner();
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

fn is_lml_mirror_start(e: &BytesStart<'_>) -> bool {
    for attr in e.attributes().flatten() {
        if attr.key.as_ref() == b"id" {
            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::Implicit1_0) {
                return v == LML_MAVEN_MIRROR_ID;
            }
        }
    }
    false
}

fn write_lml_mirror(writer: &mut Writer<Vec<u8>>, url: &str) -> Result<(), String> {
    let mut mirror = BytesStart::new("mirror");
    mirror.push_attribute(("id", LML_MAVEN_MIRROR_ID));
    mirror.push_attribute(("name", "lml-tool mirror"));
    mirror.push_attribute(("url", url));
    mirror.push_attribute(("mirrorOf", "central"));
    writer
        .write_event(Event::Empty(mirror))
        .map_err(xml_write_err)?;
    Ok(())
}

fn xml_write_err(e: std::io::Error) -> String {
    format!("XML 写入失败: {e}")
}

pub fn apply_gradle_init(repo_url: &str, with_backup: bool) -> Result<ApplyStepDto, String> {
    let path = gradle_init_path();
    if with_backup && path.is_file() {
        let _ = backup_file("gradle", &path);
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let block = format!(
        r#"{LML_GRADLE_MARKER}
allprojects {{
  repositories {{
    maven {{ url '{repo_url}' }}
    mavenCentral()
  }}
}}
"#
    );
    let body = if path.is_file() {
        let existing = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        if existing.contains(LML_GRADLE_MARKER) {
            replace_gradle_block(&existing, &block)
        } else {
            format!("{existing}\n\n{block}")
        }
    } else {
        block
    };
    fs::write(&path, body).map_err(|e| e.to_string())?;
    Ok(step_ok(
        "file",
        "gradle init.gradle",
        &format!("已写入 {}", path.display()),
    ))
}

fn replace_gradle_block(existing: &str, block: &str) -> String {
    if let Some(start) = existing.find(LML_GRADLE_MARKER) {
        let before = &existing[..start];
        format!("{before}{block}")
    } else {
        format!("{existing}\n\n{block}")
    }
}

/// 移植自 scripts/ensure-cargo-mirror.mjs
pub fn apply_cargo_mirror(
    sparse_index_url: &str,
    with_backup: bool,
) -> Result<ApplyStepDto, String> {
    let home = cargo_home();
    let path = cargo_config_path();
    if with_backup && path.is_file() {
        let _ = backup_file("cargo", &path);
    }
    if !home.is_dir() {
        fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    }

    let registry_block = format!(
        r#"[registries.rsproxy-sparse]
index = "{sparse_index_url}""#
    );

    if !path.is_file() {
        let body = format!(
            r#"# rsproxy mirror (managed by lml-tool)
[source.crates-io]
replace-with = "rsproxy-sparse"

[source.rsproxy-sparse]
registry = "{sparse_index_url}"

{registry_block}

[net]
git-fetch-with-cli = true
"#
        );
        fs::write(&path, body).map_err(|e| e.to_string())?;
        return Ok(step_ok(
            "file",
            "cargo config.toml",
            "已创建 cargo 镜像配置",
        ));
    }

    let existing = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    if existing.contains("[registries.rsproxy-sparse]") {
        return Ok(step_ok(
            "file",
            "cargo config.toml",
            "已存在 rsproxy-sparse 配置，跳过",
        ));
    }
    let body = format!("{}\n\n{registry_block}\n", existing.trim_end());
    fs::write(&path, body).map_err(|e| e.to_string())?;
    Ok(step_ok(
        "file",
        "cargo config.toml",
        "已追加 rsproxy-sparse registry",
    ))
}

pub fn read_cargo_registry() -> Option<String> {
    let path = cargo_config_path();
    let content = fs::read_to_string(path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("registry = ") || trimmed.starts_with("index = ") {
            let v = trimmed
                .split_once('=')?
                .1
                .trim()
                .trim_matches('"')
                .to_string();
            if !v.is_empty() {
                return Some(v);
            }
        }
    }
    None
}

pub fn read_maven_mirror_url() -> Option<String> {
    let path = maven_settings_path();
    let xml = fs::read_to_string(path).ok()?;
    extract_lml_mirror_url(&xml)
}

fn extract_lml_mirror_url(xml: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut in_lml = false;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                if e.name().as_ref() == b"mirror" && is_lml_mirror_start(&e) {
                    in_lml = true;
                }
            }
            Ok(Event::Empty(e)) => {
                if e.name().as_ref() == b"mirror" && is_lml_mirror_start(&e) {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"url" {
                            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                            {
                                return Some(v.into_owned());
                            }
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.name().as_ref() == b"mirror" {
                    in_lml = false;
                }
            }
            Ok(Event::Text(e)) if in_lml => {
                // nested url element style
                let _ = e;
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
        buf.clear();
    }
    None
}

pub fn read_gradle_repo() -> Option<String> {
    let path = gradle_init_path();
    let content = fs::read_to_string(path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.contains("url ") && trimmed.contains("maven") {
            if let Some(start) = trimmed.find('\'') {
                let rest = &trimmed[start + 1..];
                if let Some(end) = rest.find('\'') {
                    return Some(rest[..end].to_string());
                }
            }
        }
    }
    None
}

pub fn trusted_host_for_pip_preset(preset_id: &str, url: &str) -> Option<String> {
    if preset_id == "pip_trusted_tuna" {
        return Some("pypi.tuna.tsinghua.edu.cn".to_string());
    }
    if preset_id.starts_with("pip_trusted_") {
        return preset_id.strip_prefix("pip_trusted_").map(str::to_string);
    }
    url.trim_end_matches('/')
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn step_ok(layer: &str, action: &str, detail: &str) -> ApplyStepDto {
    ApplyStepDto {
        layer: layer.to_string(),
        action: action.to_string(),
        detail: detail.to_string(),
        success: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maven_mirror_insert_and_roundtrip() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<settings>
  <mirrors>
    <mirror id="other" url="https://example.com" mirrorOf="*"/>
  </mirrors>
</settings>"#;
        let updated =
            upsert_maven_mirror(xml, "https://maven.aliyun.com/repository/public").unwrap();
        assert!(updated.contains(r#"id="lml-tool""#));
        assert!(updated.contains("maven.aliyun.com"));
        let url = extract_lml_mirror_url(&updated);
        assert_eq!(
            url.as_deref(),
            Some("https://maven.aliyun.com/repository/public")
        );
    }

    #[test]
    fn upsert_ini_line_replaces() {
        let body = "[global]\nindex-url = https://old.example/simple\n";
        let out = upsert_ini_line(body, "index-url", "https://new.example/simple");
        assert!(out.contains("https://new.example/simple"));
        assert!(!out.contains("old.example"));
    }
    #[test]
    fn maven_rewrite_preserves_entities_outside_managed_mirror() {
        let input = "<settings><name>A &amp; B &#x1F600;</name><mirrors/></settings>";
        let updated = upsert_maven_mirror(input, "https://example.com/repo").unwrap();
        assert!(updated.contains("A &amp; B &#x1F600;"));
    }
}
