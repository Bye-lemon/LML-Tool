//! Node 生态检测（H）。

use std::path::{Path, PathBuf};

use super::detect::{first_line, run_command, where_exe};
use super::dto::{NodeEcosystemDto, RegistryLayerDto, ToolVersionDto};
use super::nvm::{detect_nvm_status, nvm_detection_warnings};
use crate::env::read_process_env;

const MANAGED_NPMRC_MARKER: &str = "# lml-tool managed";

pub fn detect_node_ecosystem(project_dir: Option<&Path>) -> NodeEcosystemDto {
    let mut warnings = Vec::new();
    let tools = detect_tools();
    let registry_layers = collect_registry_layers(project_dir);
    let effective_registry = registry_layers
        .iter()
        .find(|l| l.value.as_ref().is_some_and(|v| !v.is_empty()))
        .and_then(|l| l.value.clone());

    let global_prefix = run_command("npm", &["prefix", "-g"])
        .ok()
        .filter(|o| o.success)
        .and_then(|o| first_line(&o.stdout));

    let pnpm_store = if tools.iter().any(|t| t.name == "pnpm" && t.available) {
        run_command("pnpm", &["store", "path"])
            .ok()
            .filter(|o| o.success)
            .and_then(|o| first_line(&o.stdout))
    } else {
        None
    };

    if tools.iter().all(|t| !t.available) {
        warnings.push("未检测到 Node 工具链（node/npm/pnpm/yarn 均不可用）".to_string());
    }

    let nvm = detect_nvm_status();
    warnings.extend(nvm_detection_warnings(&nvm));
    warnings.extend(super::node_managers::node_manager_warnings());

    NodeEcosystemDto {
        tools,
        registry_layers,
        effective_registry,
        global_prefix,
        pnpm_store,
        nvm: Some(nvm),
        warnings,
    }
}

fn detect_tools() -> Vec<ToolVersionDto> {
    ["node", "npm", "pnpm", "yarn", "corepack"]
        .iter()
        .map(|&name| {
            let paths = where_exe(name);
            let path = paths.first().cloned();
            let version = path.as_ref().and_then(|_| {
                let flag = if name == "corepack" {
                    "--version"
                } else {
                    "-v"
                };
                run_command(name, &[flag])
                    .ok()
                    .filter(|o| o.success)
                    .and_then(|o| first_line(&o.stdout))
            });
            let available = version.is_some();
            ToolVersionDto {
                name: name.to_string(),
                path,
                version,
                available,
            }
        })
        .collect()
}

fn user_npmrc_path() -> PathBuf {
    if let Some(path) = read_process_env("NPM_CONFIG_USERCONFIG") {
        return PathBuf::from(path);
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".npmrc")
}

fn read_npmrc_registry(path: &Path) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    let mut result = None;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with(['#', ';']) {
            continue;
        }
        if let Some((name, value)) = trimmed.split_once('=') {
            if name.trim().eq_ignore_ascii_case("registry") && !value.trim().is_empty() {
                result = Some(value.trim().to_string());
            }
        }
    }
    result
}

pub(crate) fn collect_registry_layers(project_dir: Option<&Path>) -> Vec<RegistryLayerDto> {
    let mut layers = Vec::new();

    if let Some(v) = read_process_env("NPM_CONFIG_REGISTRY") {
        layers.push(RegistryLayerDto {
            source: "process NPM_CONFIG_REGISTRY".into(),
            path: None,
            value: Some(v),
            priority: 1,
        });
    }

    let user_npmrc = user_npmrc_path();
    if let Some(v) = read_npmrc_registry(&user_npmrc) {
        layers.push(RegistryLayerDto {
            source: "user .npmrc".into(),
            path: Some(user_npmrc.display().to_string()),
            value: Some(v),
            priority: 3,
        });
    }

    if let Some(dir) = project_dir {
        let project_npmrc = dir.join(".npmrc");
        if let Some(v) = read_npmrc_registry(&project_npmrc) {
            layers.push(RegistryLayerDto {
                source: "project .npmrc".into(),
                path: Some(project_npmrc.display().to_string()),
                value: Some(v),
                priority: 2,
            });
        }
    }

    let mut command = std::process::Command::new("npm");
    command.args(["config", "get", "registry"]).current_dir(
        project_dir
            .map(Path::to_path_buf)
            .unwrap_or_else(super::workbench::inventory::base_dir),
    );
    if let Ok(output) = crate::process::run(&mut command, std::time::Duration::from_secs(10)) {
        let out = super::detect::output_to_cmd(output);
        if out.success {
            let v = first_line(&out.stdout).filter(|s| s != "undefined" && !s.is_empty());
            layers.push(RegistryLayerDto {
                source: "npm config get registry（指定目录实测）".into(),
                path: None,
                value: v,
                priority: 0,
            });
        }
    }

    layers.sort_by_key(|l| l.priority);
    layers
}

pub fn effective_npm_registry(project_dir: Option<&Path>) -> Option<String> {
    collect_registry_layers(project_dir)
        .into_iter()
        .find_map(|l| l.value)
        .filter(|v| !v.is_empty())
}

pub fn write_user_npmrc_registry(registry_url: &str) -> Result<String, String> {
    let path = user_npmrc_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut lines: Vec<String> = if path.is_file() {
        std::fs::read_to_string(&path)
            .map_err(|e| e.to_string())?
            .lines()
            .map(str::to_string)
            .collect()
    } else {
        Vec::new()
    };

    let mut found = false;
    for line in &mut lines {
        let trimmed = line.trim();
        if trimmed.to_lowercase().starts_with("registry=") {
            *line = format!("registry={registry_url}");
            found = true;
            break;
        }
    }
    if !found {
        if !lines.is_empty() && !lines.last().map(|l| l.is_empty()).unwrap_or(true) {
            lines.push(String::new());
        }
        lines.push(MANAGED_NPMRC_MARKER.to_string());
        lines.push(format!("registry={registry_url}"));
    }

    let body = if lines.last().map(|l| l.is_empty()).unwrap_or(false) {
        lines.join("\n")
    } else {
        format!("{}\n", lines.join("\n"))
    };
    std::fs::write(&path, body).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_priority_order() {
        let layers = [
            RegistryLayerDto {
                source: "npm config".into(),
                path: None,
                value: Some("https://from-npm".into()),
                priority: 4,
            },
            RegistryLayerDto {
                source: "HKCU".into(),
                path: None,
                value: Some("https://from-hkcu".into()),
                priority: 1,
            },
        ];
        let effective = layers
            .iter()
            .min_by_key(|l| l.priority)
            .and_then(|l| l.value.clone());
        assert_eq!(effective.as_deref(), Some("https://from-hkcu"));
    }

    #[test]
    fn parse_npmrc_registry_line() {
        let dir = std::env::temp_dir().join(format!(
            "lml-npmrc-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(".npmrc");
        std::fs::write(
            &path,
            "# comment\nregistry=https://registry.npmmirror.com\n",
        )
        .unwrap();
        assert_eq!(
            read_npmrc_registry(&path).as_deref(),
            Some("https://registry.npmmirror.com")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
