//! 检测 config.toml 中镜像相关配置段是否完整。

use serde::{Deserialize, Serialize};

use crate::env::parse_env_projects;
use crate::unified_config;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MirrorsConfigStatusDto {
    #[serde(rename = "has_presets")]
    pub has_mirrors_presets: bool,
    #[serde(rename = "has_active")]
    pub has_mirrors_active: bool,
    pub has_env_goproxy: bool,
    pub has_env_npm: bool,
    pub has_env_pip: bool,
    pub has_env_uv: bool,
    #[serde(rename = "missing")]
    pub missing_sections: Vec<String>,
    pub message: String,
}

pub fn check_mirrors_config() -> Result<MirrorsConfigStatusDto, String> {
    let root = unified_config::read_full_value()?;

    let has_mirrors_presets = root
        .get("mirrors")
        .and_then(|v| v.get("presets"))
        .and_then(|v| v.as_table())
        .is_some_and(|t| !t.is_empty());

    let has_mirrors_active = root
        .get("mirrors")
        .and_then(|v| v.get("active"))
        .and_then(|v| v.as_table())
        .is_some_and(|t| !t.is_empty());

    let env_projects = root
        .get("env")
        .and_then(|v| v.as_table())
        .map(parse_env_projects)
        .unwrap_or_default();

    let has_env_goproxy = env_projects.contains_key("goproxy");
    let has_env_npm = env_projects.contains_key("npm");
    let has_env_pip = env_projects.contains_key("pip");
    let has_env_uv = env_projects.contains_key("uv");

    let mut missing_sections = Vec::new();
    if !has_mirrors_presets {
        missing_sections.push("mirrors.presets".to_string());
    }
    if !has_mirrors_active {
        missing_sections.push("mirrors.active".to_string());
    }
    if !has_env_goproxy {
        missing_sections.push("env.goproxy".to_string());
    }
    if !has_env_npm {
        missing_sections.push("env.npm".to_string());
    }
    if !has_env_pip {
        missing_sections.push("env.pip".to_string());
    }
    if !has_env_uv {
        missing_sections.push("env.uv".to_string());
    }

    let message = if missing_sections.is_empty() {
        "镜像相关配置段已就绪".to_string()
    } else {
        format!(
            "缺少 {} 个配置段：{}。可在设置 → 镜像表单中补充，或参考 samples/mirrors.toml 与 env 示例合并。",
            missing_sections.len(),
            missing_sections.join("、")
        )
    };

    Ok(MirrorsConfigStatusDto {
        has_mirrors_presets,
        has_mirrors_active,
        has_env_goproxy,
        has_env_npm,
        has_env_pip,
        has_env_uv,
        missing_sections,
        message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use toml::Value;

    #[test]
    fn full_config_has_no_missing() {
        let root: Value = toml::from_str(
            r#"
[mirrors.presets]
npm_npmmirror = "https://registry.npmmirror.com"

[mirrors.active]
npm = "npm_npmmirror"

[env.goproxy]
vars = ["GOPROXY"]
active = "cn"

[env.npm]
vars = ["NPM_CONFIG_REGISTRY"]
active = "npmmirror"

[env.pip]
vars = ["PIP_INDEX_URL"]
active = "tuna"
"#,
        )
        .unwrap();
        let has_mirrors_presets = root
            .get("mirrors")
            .and_then(|v| v.get("presets"))
            .and_then(|v| v.as_table())
            .is_some_and(|t| !t.is_empty());
        assert!(has_mirrors_presets);
        let env = root.get("env").and_then(|v| v.as_table()).unwrap();
        let projects = parse_env_projects(env);
        assert!(projects.contains_key("goproxy"));
        assert!(projects.contains_key("npm"));
        assert!(projects.contains_key("pip"));
    }

    #[test]
    fn missing_sections_detected() {
        let root: Value = toml::from_str("[mirrors.presets]\nx = \"y\"\n").unwrap();
        let has_active = root
            .get("mirrors")
            .and_then(|v| v.get("active"))
            .and_then(|v| v.as_table())
            .is_some_and(|t| !t.is_empty());
        assert!(!has_active);
    }
}
