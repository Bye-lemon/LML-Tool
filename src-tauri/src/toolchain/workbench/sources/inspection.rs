//! Observe effective sources and their configuration layers.
use super::super::{
    dto::{WorkbenchFact, WorkbenchSource},
    inventory::{base_dir, probe, resolve},
    redact,
};
use super::download::validated_url;
use super::formats::configured_file_value;
use super::{read_file, user_file, SourceSpec, SOURCES};
use std::path::{Path, PathBuf};

fn process_env(name: &str) -> Option<String> {
    std::env::vars()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value)
        .filter(|v| !v.trim().is_empty())
}

pub fn scan(project: Option<String>) -> Result<Vec<WorkbenchSource>, String> {
    let directory = match project.filter(|p| !p.trim().is_empty()) {
        Some(path) => {
            let path = PathBuf::from(path);
            if !path.is_absolute() || !path.is_dir() {
                return Err("项目目录必须是可访问的绝对路径".into());
            }
            path
        }
        None => base_dir(),
    };
    Ok(SOURCES.iter().map(|s| scan_one(s, &directory)).collect())
}

fn scan_one(s: &SourceSpec, directory: &Path) -> WorkbenchSource {
    let mut layers = Vec::new();
    let mut errors = Vec::new();
    // 只读自身配置文件的源（如 nvm-windows）没有环境变量层。
    let (current, env_label) = match s.env {
        Some(env) => {
            let current = process_env(env).or_else(|| {
                if s.id == "uv" {
                    process_env("UV_INDEX_URL")
                } else {
                    None
                }
            });
            if let Some(value) = &current {
                layers.push(WorkbenchFact {
                    tool_id: s.id.into(),
                    label: format!("应用进程 {env}"),
                    value: redact(value),
                    status: "observed".into(),
                });
            }
            if let Some(value) = crate::env::read_user_env(env) {
                layers.push(WorkbenchFact {
                    tool_id: s.id.into(),
                    label: format!("Windows 用户 {env}（未合并进当前进程）"),
                    value: redact(&value),
                    status: "persisted".into(),
                });
            }
            (current, format!("应用进程 {env}"))
        }
        None => (None, s.label.to_string()),
    };
    let mut file_value = None;
    let project_files: &[&str] = match s.id {
        "npm" => &[".npmrc"],
        "bun" => &["bunfig.toml"],
        "uv" => &["uv.toml", "pyproject.toml"],
        "cargo" => &[".cargo/config.toml", ".cargo/config"],
        _ => &[],
    };
    let mut paths: Vec<_> = project_files
        .iter()
        .map(|file| directory.join(file))
        .collect();
    if let Ok(path) = user_file(s.id) {
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    for path in paths {
        match read_file(&path).and_then(|body| {
            body.map(|body| configured_file_value(s.id, &path, &body))
                .transpose()
                .map(Option::flatten)
        }) {
            Ok(Some(value)) => {
                if file_value.is_none() {
                    file_value = Some((value.clone(), path.display().to_string()));
                }
                layers.push(WorkbenchFact {
                    tool_id: s.id.into(),
                    label: path.display().to_string(),
                    value: redact(&value),
                    status: "observed".into(),
                });
            }
            Ok(None) => {}
            Err(error) => errors.push(error),
        }
    }
    // nvm 的 npm_mirror 只影响「nvm 单独安装旧版 npm」这一步，不是 npm 装包地址；
    // 作为证据展示，不单独提供写入入口。
    if s.id == "nvm" {
        if let Ok(body) = user_file(s.id).and_then(|path| read_file(&path)) {
            if let Some(value) =
                body.and_then(|body| super::formats::nvm_key_value(&body, "npm_mirror"))
            {
                layers.push(WorkbenchFact {
                    tool_id: s.id.into(),
                    label: "settings.txt · npm_mirror（仅旧版 Node 单独安装 npm 时使用）".into(),
                    value: redact(&value),
                    status: "observed".into(),
                });
            }
        }
    }
    let from_file = file_value.is_some();
    let from_env = current.is_some();
    let (mut value, mut origin) = current
        .map(|v| (Some(v), env_label))
        .or_else(|| file_value.map(|(v, path)| (Some(v), path)))
        .unwrap_or((Some(s.default.into()), "默认地址（尚未由工具验证）".into()));
    let mut status = "inferred";
    if s.id == "npm" {
        if let Ok(program) = resolve("npm") {
            match probe(&program, &["config", "get", "registry"], directory) {
                Ok(output) if output.starts_with("http") => {
                    value = Some(output);
                    origin = format!("npm config get registry；目录 {}", directory.display());
                    status = "verified";
                }
                Ok(_) => errors.push("npm 没有返回可识别的 Registry 地址".into()),
                Err(error) => errors.push(error),
            }
        }
    }
    if s.id == "go" {
        if let Ok(program) = resolve("go") {
            match probe(&program, &["env", "GOPROXY"], directory) {
                Ok(output) => {
                    value = Some(output);
                    origin = "go env GOPROXY（禁用工具链自动下载）".into();
                    status = "verified";
                }
                Err(error) => errors.push(error),
            }
        }
    }
    if s.id == "rustup" {
        status = "observed";
    }
    if s.id == "nvm" && from_file {
        status = "observed";
    }
    if s.id == "corepack" && from_env {
        status = "observed";
    }
    if !errors.is_empty() {
        status = "unknown";
        layers.extend(errors.into_iter().map(|error| WorkbenchFact {
            tool_id: s.id.into(),
            label: "检测未完成".into(),
            value: redact(&error),
            status: "unknown".into(),
        }));
    }
    let value = value.map(|v| redact(&v));
    let test_url = value.as_deref().and_then(|v| {
        let first = v
            .split([',', '|'])
            .next()?
            .strip_prefix("sparse+")
            .unwrap_or(v.split([',', '|']).next()?);
        let base = validated_url(first).ok()?;
        let suffix = match s.id {
            "npm" | "bun" | "corepack" => "-/ping",
            "rustup" => "dist/channel-rust-stable.toml.sha256",
            "cargo" => "config.json",
            "nvm" => "index.json",
            _ => "",
        };
        Some(format!(
            "{}{separator}{suffix}",
            base.trim_end_matches('/'),
            separator = if suffix.is_empty() { "" } else { "/" }
        ))
    });
    WorkbenchSource {
        id: s.id.into(),
        label: s.label.into(),
        ecosystem: s.ecosystem.into(),
        value,
        origin,
        status: status.into(),
        layers,
        test_url,
    }
}
