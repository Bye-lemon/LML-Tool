//! 加载 env 配置、查询状态、应用 profile。

use std::path::Path;

use super::custom::{apply_project, project_profile_summaries, query_project};
use super::dto::{EnvConfigDto, ManagerEnvConfigDto, ManagerEnvStateDto};
use super::parse::parse_env_config;

fn manager_dto(id: &str, section: &super::parse::RawEnvProject) -> ManagerEnvConfigDto {
    ManagerEnvConfigDto {
        manager: id.to_string(),
        label: section
            .label
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| id.to_string()),
        vars: section.vars.clone().unwrap_or_default(),
        active: section.active.clone().unwrap_or_default(),
        profiles: project_profile_summaries(section),
    }
}

pub fn load_env_config(path: &Path) -> Result<EnvConfigDto, String> {
    let cfg = parse_env_config(path)?;
    let mut ids: Vec<_> = cfg.projects.keys().cloned().collect();
    ids.sort_by(|a, b| {
        let la = cfg
            .projects
            .get(a)
            .and_then(|s| s.label.as_ref())
            .map(|s| s.as_str())
            .unwrap_or(a.as_str());
        let lb = cfg
            .projects
            .get(b)
            .and_then(|s| s.label.as_ref())
            .map(|s| s.as_str())
            .unwrap_or(b.as_str());
        la.cmp(lb)
    });
    let managers = ids
        .into_iter()
        .filter_map(|id| cfg.projects.get(&id).map(|s| manager_dto(&id, s)))
        .collect();
    Ok(EnvConfigDto { managers })
}

pub fn get_env_states(path: &Path) -> Result<Vec<ManagerEnvStateDto>, String> {
    let cfg = parse_env_config(path)?;
    let mut ids: Vec<_> = cfg.projects.keys().cloned().collect();
    ids.sort();
    Ok(ids
        .into_iter()
        .filter_map(|id| {
            cfg.projects
                .get(&id)
                .map(|section| query_project(&id, section))
        })
        .collect())
}

fn update_active_in_env_toml(path: &Path, manager: &str, profile_id: &str) -> Result<(), String> {
    let content = if path.exists() {
        std::fs::read_to_string(path).map_err(|e| e.to_string())?
    } else {
        String::new()
    };
    let mut val: toml::Value = if content.trim().is_empty() {
        toml::Value::Table(toml::map::Map::new())
    } else {
        toml::from_str(&content).map_err(|e| format!("解析 config.toml 失败: {e}"))?
    };
    if !val.is_table() {
        val = toml::Value::Table(toml::map::Map::new());
    }
    if let Some(root) = val.as_table_mut() {
        let env = root
            .entry("env")
            .or_insert_with(|| toml::Value::Table(toml::map::Map::new()));
        if let Some(env_table) = env.as_table_mut() {
            let section = env_table
                .entry(manager.to_string())
                .or_insert_with(|| toml::Value::Table(toml::map::Map::new()));
            if let Some(sec) = section.as_table_mut() {
                sec.insert(
                    "active".to_string(),
                    toml::Value::String(profile_id.to_string()),
                );
            }
        }
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(
        path,
        toml::to_string_pretty(&val).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

pub fn apply_env_profile(path: &Path, manager: &str, profile_id: &str) -> Result<String, String> {
    let cfg = parse_env_config(path)?;
    let section = cfg
        .projects
        .get(manager)
        .ok_or_else(|| format!("未找到 env 项目: {manager}"))?;
    let msg = apply_project(section, profile_id)?;
    update_active_in_env_toml(path, manager, profile_id)?;
    Ok(msg)
}
