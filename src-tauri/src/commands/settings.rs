use std::path::PathBuf;

use serde_json::json;
use tauri::Manager;

use crate::app_state::McpState;
use crate::audit::{audit_command_err, audit_command_ok, audit_log};
use crate::dto::{IntegrationTargetDto, McpToolCategory, SkillIntegrationTargetDto};
use crate::general_settings::{load_general_settings, save_general_settings, GeneralSettings};

const LML_SKILL_SENTINEL: &str = "# lml-cli Skill";
const LML_MCP_SERVER_KEY: &str = "lml-tool";

#[derive(Clone, Copy)]
enum IntegrationFormat {
    Json,
    JsonClaudeCode,
    Yaml,
    Toml,
}

fn integration_targets(_port: u16) -> Vec<(String, String, PathBuf, IntegrationFormat)> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        out.push((
            "cursor".to_string(),
            "Cursor".to_string(),
            home.join(".cursor").join("mcp.json"),
            IntegrationFormat::Json,
        ));
        out.push((
            "codex".to_string(),
            "Codex".to_string(),
            home.join(".codex").join("config.toml"),
            IntegrationFormat::Toml,
        ));
        out.push((
            "hermes".to_string(),
            "Hermes".to_string(),
            home.join(".hermes").join("config.yaml"),
            IntegrationFormat::Yaml,
        ));
        out.push((
            "claude_code".to_string(),
            "Claude Code".to_string(),
            home.join(".claude.json"),
            IntegrationFormat::JsonClaudeCode,
        ));
    }
    #[cfg(target_os = "windows")]
    if let Some(config) = dirs::config_dir() {
        out.push((
            "claude_desktop".to_string(),
            "Claude Desktop".to_string(),
            config.join("Claude").join("claude_desktop_config.json"),
            IntegrationFormat::Json,
        ));
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = dirs::home_dir() {
        out.push((
            "claude_desktop".to_string(),
            "Claude Desktop".to_string(),
            home.join("Library")
                .join("Application Support")
                .join("Claude")
                .join("claude_desktop_config.json"),
            IntegrationFormat::Json,
        ));
    }
    out
}

fn mcp_url(port: u16) -> String {
    format!("http://127.0.0.1:{}", port)
}

fn integration_check(path: &std::path::Path, format: IntegrationFormat) -> bool {
    match format {
        IntegrationFormat::Json | IntegrationFormat::JsonClaudeCode => integration_check_json(path),
        IntegrationFormat::Yaml => integration_check_yaml(path),
        IntegrationFormat::Toml => integration_check_toml(path),
    }
}

fn integration_apply_to_path(
    path: &std::path::Path,
    port: u16,
    auth_token: Option<&str>,
    format: IntegrationFormat,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    match format {
        IntegrationFormat::Json => integration_apply_json(path, port, auth_token, false),
        IntegrationFormat::JsonClaudeCode => integration_apply_json(path, port, auth_token, true),
        IntegrationFormat::Yaml => integration_apply_yaml(path, port, auth_token),
        IntegrationFormat::Toml => integration_apply_toml(path, port, auth_token),
    }
}

fn integration_remove_from_path(
    path: &std::path::Path,
    format: IntegrationFormat,
) -> Result<(), String> {
    match format {
        IntegrationFormat::Json | IntegrationFormat::JsonClaudeCode => integration_remove_json(path),
        IntegrationFormat::Yaml => integration_remove_yaml(path),
        IntegrationFormat::Toml => integration_remove_toml(path),
    }
}

fn integration_check_json(path: &std::path::Path) -> bool {
    if !path.exists() {
        return false;
    }
    let s = match std::fs::read_to_string(path) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let root: serde_json::Value = match serde_json::from_str(&s) {
        Ok(v) => v,
        Err(_) => return false,
    };
    root.get("mcpServers")
        .and_then(|v| v.as_object())
        .is_some_and(|m| m.contains_key(LML_MCP_SERVER_KEY))
}

fn integration_apply_json(
    path: &std::path::Path,
    port: u16,
    auth_token: Option<&str>,
    claude_code_http: bool,
) -> Result<(), String> {
    let url = mcp_url(port);
    let mut root: serde_json::Value = if path.exists() {
        let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        serde_json::from_str(&s).map_err(|e| e.to_string())?
    } else {
        serde_json::Value::Object(serde_json::Map::new())
    };
    let obj = root.as_object_mut().ok_or("配置不是对象")?;
    let servers = obj
        .entry("mcpServers".to_string())
        .or_insert_with(|| serde_json::Value::Object(serde_json::Map::new()));
    let servers = servers.as_object_mut().ok_or("mcpServers 不是对象")?;
    let mut entry = serde_json::Map::new();
    if claude_code_http {
        entry.insert("type".to_string(), serde_json::Value::String("http".to_string()));
    }
    entry.insert("url".to_string(), serde_json::Value::String(url));
    if let Some(t) = auth_token.filter(|t| !t.is_empty()) {
        entry.insert(
            "headers".to_string(),
            serde_json::json!({ "Authorization": format!("Bearer {}", t) }),
        );
    }
    servers.insert(
        LML_MCP_SERVER_KEY.to_string(),
        serde_json::Value::Object(entry),
    );
    let body = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn integration_remove_json(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut root: serde_json::Value = serde_json::from_str(&s).map_err(|e| e.to_string())?;
    let obj = root.as_object_mut().ok_or("配置不是对象")?;
    if let Some(servers) = obj.get_mut("mcpServers").and_then(|v| v.as_object_mut()) {
        servers.remove(LML_MCP_SERVER_KEY);
    }
    let body = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn integration_check_yaml(path: &std::path::Path) -> bool {
    if !path.exists() {
        return false;
    }
    let s = match std::fs::read_to_string(path) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let root: serde_yaml::Value = match serde_yaml::from_str(&s) {
        Ok(v) => v,
        Err(_) => return false,
    };
    root.get("mcp_servers")
        .and_then(|v| v.as_mapping())
        .is_some_and(|m| m.contains_key(serde_yaml::Value::String(LML_MCP_SERVER_KEY.to_string())))
}

fn integration_apply_yaml(
    path: &std::path::Path,
    port: u16,
    auth_token: Option<&str>,
) -> Result<(), String> {
    let url = mcp_url(port);
    let mut root: serde_yaml::Value = if path.exists() {
        let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        serde_yaml::from_str(&s).map_err(|e| e.to_string())?
    } else {
        serde_yaml::Value::Mapping(serde_yaml::Mapping::new())
    };
    let obj = root
        .as_mapping_mut()
        .ok_or("Hermes 配置不是 YAML 对象")?;
    let servers = obj
        .entry(serde_yaml::Value::String("mcp_servers".to_string()))
        .or_insert_with(|| serde_yaml::Value::Mapping(serde_yaml::Mapping::new()));
    let servers = servers
        .as_mapping_mut()
        .ok_or("mcp_servers 不是 YAML 对象")?;
    let mut entry = serde_yaml::Mapping::new();
    entry.insert(
        serde_yaml::Value::String("url".to_string()),
        serde_yaml::Value::String(url),
    );
    if let Some(t) = auth_token.filter(|t| !t.is_empty()) {
        let mut headers = serde_yaml::Mapping::new();
        headers.insert(
            serde_yaml::Value::String("Authorization".to_string()),
            serde_yaml::Value::String(format!("Bearer {}", t)),
        );
        entry.insert(
            serde_yaml::Value::String("headers".to_string()),
            serde_yaml::Value::Mapping(headers),
        );
    }
    servers.insert(
        serde_yaml::Value::String(LML_MCP_SERVER_KEY.to_string()),
        serde_yaml::Value::Mapping(entry),
    );
    let body = serde_yaml::to_string(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn integration_remove_yaml(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut root: serde_yaml::Value = serde_yaml::from_str(&s).map_err(|e| e.to_string())?;
    let obj = root
        .as_mapping_mut()
        .ok_or("Hermes 配置不是 YAML 对象")?;
    if let Some(servers) = obj
        .get_mut(serde_yaml::Value::String("mcp_servers".to_string()))
        .and_then(|v| v.as_mapping_mut())
    {
        servers.remove(serde_yaml::Value::String(LML_MCP_SERVER_KEY.to_string()));
    }
    let body = serde_yaml::to_string(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn integration_check_toml(path: &std::path::Path) -> bool {
    if !path.exists() {
        return false;
    }
    let s = match std::fs::read_to_string(path) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let root: toml::Value = match toml::from_str(&s) {
        Ok(v) => v,
        Err(_) => return false,
    };
    root.get("mcp_servers")
        .and_then(|v| v.as_table())
        .is_some_and(|m| m.contains_key(LML_MCP_SERVER_KEY))
}

fn integration_apply_toml(
    path: &std::path::Path,
    port: u16,
    auth_token: Option<&str>,
) -> Result<(), String> {
    let url = mcp_url(port);
    let mut root: toml::Value = if path.exists() {
        let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        toml::from_str(&s).map_err(|e| e.to_string())?
    } else {
        toml::Value::Table(toml::map::Map::new())
    };
    let obj = root.as_table_mut().ok_or("Codex 配置不是 TOML 对象")?;
    let servers = obj
        .entry("mcp_servers".to_string())
        .or_insert_with(|| toml::Value::Table(toml::map::Map::new()));
    let servers = servers.as_table_mut().ok_or("mcp_servers 不是 TOML 对象")?;
    let mut entry = toml::map::Map::new();
    entry.insert("url".to_string(), toml::Value::String(url));
    if let Some(t) = auth_token.filter(|t| !t.is_empty()) {
        let mut headers = toml::map::Map::new();
        headers.insert(
            "Authorization".to_string(),
            toml::Value::String(format!("Bearer {}", t)),
        );
        entry.insert(
            "http_headers".to_string(),
            toml::Value::Table(headers),
        );
    }
    servers.insert(
        LML_MCP_SERVER_KEY.to_string(),
        toml::Value::Table(entry),
    );
    let body = toml::to_string_pretty(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn integration_remove_toml(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut root: toml::Value = toml::from_str(&s).map_err(|e| e.to_string())?;
    let obj = root.as_table_mut().ok_or("Codex 配置不是 TOML 对象")?;
    if let Some(servers) = obj.get_mut("mcp_servers").and_then(|v| v.as_table_mut()) {
        servers.remove(LML_MCP_SERVER_KEY);
    }
    let body = toml::to_string_pretty(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn skill_integration_targets() -> Vec<(String, String, PathBuf)> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        out.push((
            "cursor_skill".to_string(),
            "Cursor（Skill）".to_string(),
            home.join(".cursor")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
        out.push((
            "codex_skill".to_string(),
            "Codex（Skill）".to_string(),
            home.join(".codex")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
        out.push((
            "hermes_skill".to_string(),
            "Hermes（Skill）".to_string(),
            home.join(".hermes")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
        out.push((
            "claude_code_skill".to_string(),
            "Claude Code（Skill）".to_string(),
            home.join(".claude")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
    }
    out
}

fn lml_cli_skill_template() -> &'static str {
    include_str!("../samples/lml_cli_skill.md")
}

fn skill_integration_check(path: &std::path::Path) -> bool {
    if !path.exists() {
        return false;
    }
    let s = match std::fs::read_to_string(path) {
        Ok(s) => s,
        Err(_) => return false,
    };
    s.contains(LML_SKILL_SENTINEL)
}

fn skill_integration_apply_to_path(path: &std::path::Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, lml_cli_skill_template()).map_err(|e| e.to_string())?;
    Ok(())
}

fn skill_integration_remove_from_path(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    std::fs::remove_file(path).map_err(|e| e.to_string())?;
    Ok(())
}

fn legacy_cursor_rule_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".cursor").join("rules").join("lml-cli-skill.mdc"))
}

pub fn do_restart_mcp_server(state: &McpState) -> Result<(), String> {
    let settings = load_general_settings();

    {
        let mut guard = state.shutdown_tx.lock().map_err(|e| e.to_string())?;
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
    }

    if settings.mcp_enabled {
        let (tx, rx) = tokio::sync::oneshot::channel();
        {
            let mut guard = state.shutdown_tx.lock().map_err(|e| e.to_string())?;
            *guard = Some(tx);
        }
        let s = settings.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
            if let Err(e) = crate::mcp::run_server(s, rx).await {
                eprintln!("MCP server error: {}", e);
            }
        });
    }

    Ok(())
}

#[tauri::command]
pub fn get_general_settings() -> Result<GeneralSettings, String> {
    Ok(load_general_settings())
}

#[tauri::command]
pub fn update_general_settings(cfg: GeneralSettings) -> Result<(), String> {
    let res = save_general_settings(&cfg);
    match &res {
        Ok(()) => audit_command_ok("update_general_settings", json!({})),
        Err(err) => audit_command_err("update_general_settings", json!({}), err),
    }
    res
}

#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    audit_log("quit_app", json!({ "reason": "user_initiated" }));
    app.exit(0);
}

#[tauri::command]
pub fn restart_mcp_server(state: tauri::State<McpState>) -> Result<(), String> {
    let res = do_restart_mcp_server(&state);
    match &res {
        Ok(()) => audit_command_ok("restart_mcp_server", json!({})),
        Err(err) => audit_command_err("restart_mcp_server", json!({}), err),
    }
    res
}

#[tauri::command]
pub async fn save_mcp_settings_and_restart(
    state: tauri::State<'_, McpState>,
    cfg: GeneralSettings,
) -> Result<(), String> {
    let cfg = std::sync::Arc::new(cfg);
    let cfg_clone = std::sync::Arc::clone(&cfg);
    let save_res =
        tauri::async_runtime::spawn_blocking(move || save_general_settings(cfg_clone.as_ref()))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string());
    if let Err(err) = &save_res {
        audit_command_err("save_mcp_settings", json!({}), err);
        return save_res;
    }
    let restart_res = do_restart_mcp_server(&state);
    match &restart_res {
        Ok(()) => audit_command_ok("save_mcp_settings_and_restart", json!({})),
        Err(err) => audit_command_err("save_mcp_settings_and_restart", json!({}), err),
    }
    restart_res
}

#[tauri::command]
pub fn get_integration_targets() -> Result<Vec<IntegrationTargetDto>, String> {
    let settings = load_general_settings();
    let port = settings.mcp_port;
    let targets = integration_targets(port);
    let mut out = Vec::new();
    for (id, name, path, format) in targets {
        let integrated = integration_check(&path, format);
        out.push(IntegrationTargetDto {
            config_path: path.to_string_lossy().to_string(),
            id,
            name,
            integrated,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn get_skill_integration_targets() -> Result<Vec<SkillIntegrationTargetDto>, String> {
    let targets = skill_integration_targets();
    let mut out = Vec::new();
    for (id, name, path) in targets {
        let integrated = skill_integration_check(&path);
        out.push(SkillIntegrationTargetDto {
            skill_path: path.to_string_lossy().to_string(),
            id,
            name,
            integrated,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn integration_apply(agent_id: String) -> Result<(), String> {
    let settings = load_general_settings();
    let port = settings.mcp_port;
    let auth_token = settings.mcp_auth_token.as_deref();
    let targets = integration_targets(port);
    let path = targets
        .into_iter()
        .find(|(id, _, _, _)| *id == agent_id)
        .map(|(_, _, p, format)| (p, format))
        .ok_or_else(|| "未知智能体".to_string())?;
    let (path, format) = path;
    let res = integration_apply_to_path(&path, port, auth_token, format);
    match &res {
        Ok(()) => audit_command_ok(
            "integration_apply",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "integration_apply",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn integration_remove(agent_id: String) -> Result<(), String> {
    let settings = load_general_settings();
    let _ = settings;
    let targets = integration_targets(0);
    let path = targets
        .into_iter()
        .find(|(id, _, _, _)| *id == agent_id)
        .map(|(_, _, p, format)| (p, format))
        .ok_or_else(|| "未知智能体".to_string())?;
    let (path, format) = path;
    let res = integration_remove_from_path(&path, format);
    match &res {
        Ok(()) => audit_command_ok(
            "integration_remove",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "integration_remove",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn skill_integration_apply(agent_id: String) -> Result<(), String> {
    let targets = skill_integration_targets();
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| "未知智能体".to_string())?;

    if agent_id == "cursor_skill" {
        if let Some(p) = legacy_cursor_rule_path() {
            let _ = std::fs::remove_file(p);
        }
    }
    let res = skill_integration_apply_to_path(&path);
    match &res {
        Ok(()) => audit_command_ok(
            "skill_integration_apply",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "skill_integration_apply",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn skill_integration_remove(agent_id: String) -> Result<(), String> {
    let targets = skill_integration_targets();
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| "未知智能体".to_string())?;

    if agent_id == "cursor_skill" {
        if let Some(p) = legacy_cursor_rule_path() {
            let _ = std::fs::remove_file(p);
        }
    }
    let res = skill_integration_remove_from_path(&path);
    match &res {
        Ok(()) => audit_command_ok(
            "skill_integration_remove",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "skill_integration_remove",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn get_mcp_enabled() -> Result<bool, String> {
    Ok(load_general_settings().mcp_enabled)
}

#[tauri::command]
pub fn toggle_mcp_server(state: tauri::State<McpState>) -> Result<bool, String> {
    let mut settings = load_general_settings();
    settings.mcp_enabled = !settings.mcp_enabled;
    if let Err(err) = save_general_settings(&settings).map_err(|e| e.to_string()) {
        audit_command_err(
            "toggle_mcp_server",
            json!({ "enabled": settings.mcp_enabled }),
            &err,
        );
        return Err(err);
    }
    let enabled = settings.mcp_enabled;
    let restart_res = restart_mcp_server(state);
    match &restart_res {
        Ok(()) => audit_command_ok("toggle_mcp_server", json!({ "enabled": enabled })),
        Err(err) => audit_command_err("toggle_mcp_server", json!({ "enabled": enabled }), err),
    }
    restart_res.map(|_| enabled)
}

#[tauri::command]
pub fn generate_mcp_auth_token() -> Result<String, String> {
    use base64::Engine;
    let mut buf = [0u8; 24];
    getrandom::getrandom(&mut buf).map_err(|e| e.to_string())?;
    let token = base64::engine::general_purpose::STANDARD.encode(buf);
    let mut settings = load_general_settings();
    settings.mcp_auth_token = Some(token.clone());
    let res = save_general_settings(&settings).map_err(|e| e.to_string());
    match &res {
        Ok(()) => {
            audit_command_ok("generate_mcp_auth_token", json!({}));
            Ok(token)
        }
        Err(err) => {
            audit_command_err("generate_mcp_auth_token", json!({}), err);
            Err(err.clone())
        }
    }
}

#[tauri::command]
pub fn get_mcp_tool_categories() -> Vec<McpToolCategory> {
    crate::mcp::catalog::tool_categories_for_ui()
}

#[tauri::command]
pub fn show_main_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}
