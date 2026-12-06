pub(crate) const LML_MCP_SERVER_KEY: &str = "lml-tool";

#[derive(Clone, Copy)]
pub(crate) enum IntegrationFormat {
    Json,
    JsonClaudeCode,
    Yaml,
    Toml,
}

pub(crate) fn mcp_url(port: u16) -> String {
    format!("http://127.0.0.1:{}", port)
}

pub(crate) fn integration_check(path: &std::path::Path, format: IntegrationFormat) -> bool {
    match format {
        IntegrationFormat::Json | IntegrationFormat::JsonClaudeCode => integration_check_json(path),
        IntegrationFormat::Yaml => integration_check_yaml(path),
        IntegrationFormat::Toml => integration_check_toml(path),
    }
}

pub(crate) fn integration_apply_to_path(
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

pub(crate) fn integration_remove_from_path(
    path: &std::path::Path,
    format: IntegrationFormat,
) -> Result<(), String> {
    match format {
        IntegrationFormat::Json | IntegrationFormat::JsonClaudeCode => {
            integration_remove_json(path)
        }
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
        entry.insert(
            "type".to_string(),
            serde_json::Value::String("http".to_string()),
        );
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
    let root: serde_norway::Value = match serde_norway::from_str(&s) {
        Ok(v) => v,
        Err(_) => return false,
    };
    root.get("mcp_servers")
        .and_then(|v| v.as_mapping())
        .is_some_and(|m| {
            m.contains_key(serde_norway::Value::String(LML_MCP_SERVER_KEY.to_string()))
        })
}

fn integration_apply_yaml(
    path: &std::path::Path,
    port: u16,
    auth_token: Option<&str>,
) -> Result<(), String> {
    let url = mcp_url(port);
    let mut root: serde_norway::Value = if path.exists() {
        let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        serde_norway::from_str(&s).map_err(|e| e.to_string())?
    } else {
        serde_norway::Value::Mapping(serde_norway::Mapping::new())
    };
    let obj = root.as_mapping_mut().ok_or("Hermes 配置不是 YAML 对象")?;
    let servers = obj
        .entry(serde_norway::Value::String("mcp_servers".to_string()))
        .or_insert_with(|| serde_norway::Value::Mapping(serde_norway::Mapping::new()));
    let servers = servers
        .as_mapping_mut()
        .ok_or("mcp_servers 不是 YAML 对象")?;
    let mut entry = serde_norway::Mapping::new();
    entry.insert(
        serde_norway::Value::String("url".to_string()),
        serde_norway::Value::String(url),
    );
    if let Some(t) = auth_token.filter(|t| !t.is_empty()) {
        let mut headers = serde_norway::Mapping::new();
        headers.insert(
            serde_norway::Value::String("Authorization".to_string()),
            serde_norway::Value::String(format!("Bearer {}", t)),
        );
        entry.insert(
            serde_norway::Value::String("headers".to_string()),
            serde_norway::Value::Mapping(headers),
        );
    }
    servers.insert(
        serde_norway::Value::String(LML_MCP_SERVER_KEY.to_string()),
        serde_norway::Value::Mapping(entry),
    );
    let body = serde_norway::to_string(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn integration_remove_yaml(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut root: serde_norway::Value = serde_norway::from_str(&s).map_err(|e| e.to_string())?;
    let obj = root.as_mapping_mut().ok_or("Hermes 配置不是 YAML 对象")?;
    if let Some(servers) = obj
        .get_mut(serde_norway::Value::String("mcp_servers".to_string()))
        .and_then(|v| v.as_mapping_mut())
    {
        servers.remove(serde_norway::Value::String(LML_MCP_SERVER_KEY.to_string()));
    }
    let body = serde_norway::to_string(&root).map_err(|e| e.to_string())?;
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
        entry.insert("http_headers".to_string(), toml::Value::Table(headers));
    }
    servers.insert(LML_MCP_SERVER_KEY.to_string(), toml::Value::Table(entry));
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
