//! `[general]` 段读写与 MCP 工具 ID 推导。

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::mcp;
use crate::paths::general_config_path;
use crate::unified_config;

pub(crate) const DEFAULT_MCP_PORT: u16 = 12806;
pub(crate) const DEFAULT_WEBSTACK_MIRROR_URL: &str =
    "https://raw.githubusercontent.com/Bye-lemon/Navi/main/exampleSite/data/webstack.yml";

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct GeneralSettings {
    pub close_behavior: String,
    pub autostart_enabled: bool,
    pub start_minimized: bool,
    #[serde(default = "default_theme_mode")]
    pub theme_mode: String,
    #[serde(default)]
    pub mcp_enabled: bool,
    #[serde(default = "default_mcp_port")]
    pub mcp_port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_tool_ids: Option<Vec<String>>,
    #[serde(default = "default_true", skip_serializing)]
    pub mcp_tools_ec2: bool,
    #[serde(default = "default_true", skip_serializing)]
    pub mcp_tools_network: bool,
    #[serde(default = "default_true", skip_serializing)]
    pub mcp_tools_proxy: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_auth_token: Option<String>,
    #[serde(default = "default_webstack_mirror_url")]
    pub webstack_mirror_url: String,
    #[serde(default)]
    pub webstack_sync_interval_minutes: u32,
}

fn default_mcp_port() -> u16 {
    DEFAULT_MCP_PORT
}

fn default_true() -> bool {
    true
}

fn default_theme_mode() -> String {
    "system".to_string()
}

fn default_webstack_mirror_url() -> String {
    DEFAULT_WEBSTACK_MIRROR_URL.to_string()
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            close_behavior: "to_tray".to_string(),
            autostart_enabled: false,
            start_minimized: false,
            theme_mode: default_theme_mode(),
            mcp_enabled: false,
            mcp_port: DEFAULT_MCP_PORT,
            mcp_tool_ids: None,
            mcp_tools_ec2: true,
            mcp_tools_network: true,
            mcp_tools_proxy: true,
            mcp_auth_token: None,
            webstack_mirror_url: default_webstack_mirror_url(),
            webstack_sync_interval_minutes: 0,
        }
    }
}

pub fn effective_mcp_tool_ids(settings: &GeneralSettings) -> Vec<String> {
    if let Some(ref ids) = settings.mcp_tool_ids {
        return ids.clone();
    }
    let mut out = Vec::new();
    if settings.mcp_tools_ec2 {
        out.extend(mcp::ec2_tool_ids().iter().map(|s| (*s).to_string()));
    }
    if settings.mcp_tools_network {
        out.extend(mcp::network_tool_ids().iter().map(|s| (*s).to_string()));
    }
    if settings.mcp_tools_proxy {
        out.extend(mcp::proxy_tool_ids().iter().map(|s| (*s).to_string()));
    }
    out
}

pub fn load_general_settings_checked() -> Result<GeneralSettings, String> {
    let val = unified_config::read_full_value()?;
    if val.as_table().is_some_and(|t| t.is_empty()) {
        return Ok(GeneralSettings::default());
    }
    let general = match val.get("general") {
        Some(general) => general,
        None if val.get("close_behavior").is_some() => &val,
        None => return Ok(GeneralSettings::default()),
    };
    general
        .clone()
        .try_into()
        .map_err(|e| format!("通用配置无效: {e}"))
}

#[cfg(test)]
#[derive(Deserialize)]
struct GeneralConfigRoot {
    general: Option<GeneralSettings>,
}

/// UI shell fallback never starts MCP on a failed configuration/credential read.
pub fn load_general_settings() -> GeneralSettings {
    load_general_settings_checked().unwrap_or_else(|error| {
        crate::logging::warn(
            "settings",
            format!("读取通用配置失败，MCP 保持关闭: {error}"),
        );
        GeneralSettings::default()
    })
}

pub fn save_general_settings(cfg: &GeneralSettings) -> Result<(), String> {
    let mut safe_cfg = cfg.clone();
    if safe_cfg
        .mcp_auth_token
        .as_deref()
        .is_none_or(|token| token.trim().is_empty())
    {
        safe_cfg.mcp_enabled = false;
    }
    let path = general_config_path();
    let inner = toml::to_string_pretty(&safe_cfg).map_err(|e| e.to_string())?;
    let snippet = format!("[general]\n{inner}");
    let res = unified_config::write_section("general.toml", &snippet);
    match &res {
        Ok(()) => audit_command_ok("save_general_settings", json!({ "path": path })),
        Err(err) => audit_command_err("save_general_settings", json!({ "path": path }), err),
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp;

    #[test]
    fn legacy_mcp_tools_ec2_false_excludes_ec2_from_effective_ids() {
        let toml_str = r#"
close_behavior = "to_tray"
autostart_enabled = false
start_minimized = false
mcp_tools_ec2 = false
mcp_tools_network = true
mcp_tools_proxy = true
"#;
        let settings: GeneralSettings = toml::from_str(toml_str).unwrap();
        let ids = effective_mcp_tool_ids(&settings);
        for id in mcp::ec2_tool_ids() {
            assert!(
                !ids.iter().any(|x| x == *id),
                "ec2 tool {id} should be excluded"
            );
        }
        assert!(ids.iter().any(|id| id.starts_with("network_")));
        assert!(ids.iter().any(|id| id.starts_with("proxy_")));
    }

    #[test]
    fn serialize_omits_deprecated_mcp_tools_flags() {
        let cfg = GeneralSettings {
            mcp_tools_ec2: false,
            mcp_tools_network: true,
            mcp_tools_proxy: false,
            ..Default::default()
        };
        let inner = toml::to_string_pretty(&cfg).unwrap();
        assert!(!inner.contains("mcp_tools_ec2"));
        assert!(!inner.contains("mcp_tools_network"));
        assert!(!inner.contains("mcp_tools_proxy"));
    }

    #[test]
    fn mcp_tool_ids_takes_precedence_over_legacy_flags() {
        let settings = GeneralSettings {
            mcp_tools_ec2: true,
            mcp_tool_ids: Some(vec!["proxy_get_state".to_string()]),
            ..Default::default()
        };
        assert_eq!(
            effective_mcp_tool_ids(&settings),
            vec!["proxy_get_state".to_string()]
        );
    }

    #[test]
    fn explicitly_empty_tool_list_denies_every_tool() {
        let settings = GeneralSettings {
            mcp_tool_ids: Some(vec![]),
            ..Default::default()
        };
        assert!(effective_mcp_tool_ids(&settings).is_empty());
    }

    #[test]
    fn deserialize_general_section_with_legacy_flags() {
        let root = r#"
[general]
close_behavior = "to_tray"
autostart_enabled = false
start_minimized = false
mcp_tools_ec2 = false
"#;
        let parsed: GeneralConfigRoot = toml::from_str(root).unwrap();
        let g = parsed.general.expect("general section");
        assert!(!g.mcp_tools_ec2);
        let ids = effective_mcp_tool_ids(&g);
        for id in mcp::ec2_tool_ids() {
            assert!(!ids.iter().any(|x| x == *id));
        }
    }

    #[test]
    fn legacy_all_false_flags_remain_deny_all() {
        let settings = GeneralSettings {
            mcp_tools_ec2: false,
            mcp_tools_network: false,
            mcp_tools_proxy: false,
            ..Default::default()
        };
        assert!(effective_mcp_tool_ids(&settings).is_empty());
    }
}
