//! env 配置解析：所有项目统一为 `vars` + Profile（键名即环境变量名）。

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;
use toml::Value;

#[derive(Debug, Clone, Deserialize, Default)]
pub(crate) struct RawEnvProject {
    pub(crate) label: Option<String>,
    pub(crate) vars: Option<Vec<String>>,
    pub(crate) secret_vars: Option<Vec<String>>,
    pub(crate) active: Option<String>,
    pub(crate) profiles: Option<HashMap<String, Value>>,
}

#[derive(Default)]
pub(crate) struct ParsedEnvConfig {
    pub(crate) projects: HashMap<String, RawEnvProject>,
}

pub(crate) fn normalize_env_project(_id: &str, value: &Value) -> Option<RawEnvProject> {
    let table = value.as_table()?;
    if !table
        .get("vars")
        .and_then(|v| v.as_array())
        .is_some_and(|a| !a.is_empty())
    {
        return None;
    }
    value.clone().try_into().ok()
}

pub(crate) fn parse_env_projects(
    env: &toml::map::Map<String, Value>,
) -> HashMap<String, RawEnvProject> {
    let mut projects = HashMap::new();
    for (key, value) in env {
        if let Some(section) = normalize_env_project(key, value) {
            projects.insert(key.clone(), section);
        }
    }
    projects
}

pub(crate) fn parse_env_config(path: &Path) -> Result<ParsedEnvConfig, String> {
    if !path.exists() {
        return Ok(ParsedEnvConfig::default());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut raw: Value =
        toml::from_str(&s).map_err(|e| format!("解析 config.toml [env] 段失败: {e}"))?;
    crate::secrets::hydrate_root(&mut raw);
    let root = raw.as_table().cloned().unwrap_or_default();
    let env = root.get("env").and_then(|v| v.as_table());
    Ok(ParsedEnvConfig {
        projects: env.map(parse_env_projects).unwrap_or_default(),
    })
}

pub(crate) fn project_secret_vars(section: &RawEnvProject) -> Vec<String> {
    if let Some(explicit) = section.secret_vars.as_ref().filter(|v| !v.is_empty()) {
        return explicit.clone();
    }
    section
        .vars
        .clone()
        .unwrap_or_default()
        .into_iter()
        .filter(|v| is_secret_env_var(v))
        .collect()
}

pub(crate) fn var_is_secret(var: &str, section: &RawEnvProject) -> bool {
    project_secret_vars(section).iter().any(|v| v == var)
}

pub(crate) fn is_secret_env_var(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    upper.contains("SECRET")
        || upper.contains("PASSWORD")
        || upper.contains("TOKEN")
        || upper.ends_with("_KEY")
        || upper.contains("API_KEY")
}
