//! Bun 生态检测。

use std::path::{Path, PathBuf};

use super::detect::{first_line, run_command, where_exe};
use super::dto::{BunEcosystemDto, RegistryLayerDto, ToolVersionDto};
use crate::env::read_effective_env;

pub fn detect_bun_ecosystem(project_dir: Option<&Path>) -> BunEcosystemDto {
    let mut warnings = Vec::new();
    let tools = detect_tools();
    let registry_layers = collect_registry_layers(project_dir);
    let effective_registry = registry_layers
        .iter()
        .find(|l| l.value.as_ref().is_some_and(|v| !v.is_empty()))
        .and_then(|l| l.value.clone());

    let bunfig_path = resolve_primary_bunfig_path(project_dir);

    if tools.iter().all(|t| !t.available) {
        warnings.push("未检测到 Bun（bun / bunx 均不可用）".to_string());
    }

    BunEcosystemDto {
        tools,
        registry_layers,
        effective_registry,
        bunfig_path,
        warnings,
    }
}

fn detect_tools() -> Vec<ToolVersionDto> {
    ["bun", "bunx"]
        .iter()
        .map(|&name| {
            let paths = where_exe(name);
            let path = paths.first().cloned();
            let version = path.as_ref().and_then(|_| {
                run_command(name, &["--version"])
                    .ok()
                    .filter(|o| o.success)
                    .and_then(|o| first_line(&o.stdout))
            });
            ToolVersionDto {
                name: name.to_string(),
                path,
                version,
                available: paths.first().is_some(),
            }
        })
        .collect()
}

fn user_bunfig_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".bunfig.toml")
}

fn resolve_primary_bunfig_path(project_dir: Option<&Path>) -> Option<String> {
    if let Some(dir) = project_dir {
        let project = dir.join("bunfig.toml");
        if project.is_file() {
            return Some(project.display().to_string());
        }
    }
    let user = user_bunfig_path();
    if user.is_file() {
        return Some(user.display().to_string());
    }
    None
}

/// 从 bunfig.toml 读取 `[install].registry` 或顶层 `install.registry`。
pub(crate) fn parse_bunfig_registry(content: &str) -> Option<String> {
    let parsed: toml::Value = toml::from_str(content).ok()?;
    if let Some(install) = parsed.get("install").and_then(|v| v.as_table()) {
        for key in ["registry", "defaultRegistry", "default_registry"] {
            if let Some(v) = install.get(key).and_then(|v| v.as_str()) {
                if !v.is_empty() {
                    return Some(v.to_string());
                }
            }
        }
    }
    for key in ["registry", "defaultRegistry"] {
        if let Some(v) = parsed.get(key).and_then(|v| v.as_str()) {
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn read_bunfig_registry(path: &Path) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    parse_bunfig_registry(&content)
}

pub(crate) fn collect_registry_layers(project_dir: Option<&Path>) -> Vec<RegistryLayerDto> {
    let mut layers = Vec::new();

    if let Some(v) = read_effective_env("BUN_CONFIG_REGISTRY") {
        layers.push(RegistryLayerDto {
            source: "HKCU/process BUN_CONFIG_REGISTRY".into(),
            path: None,
            value: Some(v),
            priority: 1,
        });
    }

    let user_bunfig = user_bunfig_path();
    if let Some(v) = read_bunfig_registry(&user_bunfig) {
        layers.push(RegistryLayerDto {
            source: "user bunfig.toml".into(),
            path: Some(user_bunfig.display().to_string()),
            value: Some(v),
            priority: 2,
        });
    }

    if let Some(dir) = project_dir {
        let project_bunfig = dir.join("bunfig.toml");
        if let Some(v) = read_bunfig_registry(&project_bunfig) {
            layers.push(RegistryLayerDto {
                source: "project bunfig.toml".into(),
                path: Some(project_bunfig.display().to_string()),
                value: Some(v),
                priority: 3,
            });
        }
    }

    if where_exe("bun").first().is_some() {
        if let Ok(out) = run_command("bun", &["pm", "config", "get", "registry"]) {
            if out.success {
                let v = first_line(&out.stdout).filter(|s| s != "undefined" && !s.is_empty());
                layers.push(RegistryLayerDto {
                    source: "bun pm config get registry".into(),
                    path: None,
                    value: v,
                    priority: 4,
                });
            }
        }
    }

    layers.sort_by_key(|l| l.priority);
    layers
}

pub fn effective_bun_registry(project_dir: Option<&Path>) -> Option<String> {
    collect_registry_layers(project_dir)
        .into_iter()
        .find_map(|l| l.value)
        .filter(|v| !v.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_bunfig_install_registry() {
        let content = r#"
[install]
registry = "https://registry.npmmirror.com"
"#;
        assert_eq!(
            parse_bunfig_registry(content).as_deref(),
            Some("https://registry.npmmirror.com")
        );
    }

    #[test]
    fn parse_bunfig_default_registry_key() {
        let content = r#"
[install]
defaultRegistry = "https://registry.npmjs.org"
"#;
        assert_eq!(
            parse_bunfig_registry(content).as_deref(),
            Some("https://registry.npmjs.org")
        );
    }

    #[test]
    fn parse_bunfig_empty_returns_none() {
        assert!(parse_bunfig_registry("[install]\ncache = true\n").is_none());
    }

    #[test]
    fn registry_priority_order() {
        let layers = vec![
            RegistryLayerDto {
                source: "bun pm".into(),
                path: None,
                value: Some("https://from-bun-pm".into()),
                priority: 4,
            },
            RegistryLayerDto {
                source: "env".into(),
                path: None,
                value: Some("https://from-env".into()),
                priority: 1,
            },
        ];
        let effective = layers
            .iter()
            .min_by_key(|l| l.priority)
            .and_then(|l| l.value.clone());
        assert_eq!(effective.as_deref(), Some("https://from-env"));
    }
}
