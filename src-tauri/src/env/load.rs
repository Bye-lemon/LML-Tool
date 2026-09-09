//! 加载 env 配置、查询状态、应用 profile。

use std::path::Path;

use super::custom::{project_changes, project_profile_summaries, query_project};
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
    if path != crate::unified_config::config_path() {
        return Err("仅允许修改当前统一配置".into());
    }
    crate::unified_config::update_config(|root| {
        let section = root
            .get_mut("env")
            .and_then(|env| env.get_mut(manager))
            .and_then(toml::Value::as_table_mut)
            .ok_or("项目配置已变化，请重新加载")?;
        if section
            .get("profiles")
            .and_then(|p| p.get(profile_id))
            .is_none()
        {
            return Err("Profile 已变化，请重新加载".into());
        }
        section.insert("active".into(), toml::Value::String(profile_id.into()));
        Ok(())
    })
}

pub fn apply_env_profile(path: &Path, manager: &str, profile_id: &str) -> Result<String, String> {
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    let cfg = parse_env_config(path)?;
    let section = cfg
        .projects
        .get(manager)
        .ok_or_else(|| format!("未找到 env 项目: {manager}"))?;
    let changes = project_changes(section, profile_id)?;
    let _guard = super::platform::ENV_WRITE_LOCK
        .lock()
        .map_err(|_| "环境变量操作锁不可用")?;
    super::transaction::apply_changes(&mut super::platform::NativeEnvStore, &changes, || {
        update_active_in_env_toml(path, manager, profile_id)
    })?;
    Ok(format!("已应用 env 项目（{} 个变量）", changes.len()))
}
