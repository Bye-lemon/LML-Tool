//! 健康检查、操作日志读取、诊断包导出、凭据状态。

use crate::audit::{self, AuditLogEntry};
use crate::general_settings::load_general_settings;
use crate::paths::config_dir;
use crate::secrets;
use crate::unified_config;
use serde::Serialize;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use tauri::{AppHandle, Manager};

use zip::write::SimpleFileOptions;
use zip::ZipWriter;

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct CredentialKeyStatus {
    pub key: String,
    pub label: String,
    pub stored: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct ToolchainSummaryDto {
    pub node_available: bool,
    pub python_available: bool,
    pub npm_registry: Option<String>,
    pub pypi_index: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct HealthStatusDto {
    pub app_version: String,
    pub config_dir: String,
    pub config_dir_exists: bool,
    pub close_behavior: String,
    pub autostart_configured: bool,
    pub mcp_enabled: bool,
    pub mcp_running: bool,
    pub credential_manager: String,
    pub credential_keys_stored: u32,
    pub credential_keys_total: u32,
    pub ec2_tenant_count: u32,
    pub network_online: Option<bool>,
    pub toolchain_summary: Option<ToolchainSummaryDto>,
    pub checks: Vec<HealthCheckItem>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct HealthCheckItem {
    pub id: String,
    pub label: String,
    pub status: String,
    pub detail: String,
}

fn credential_manager_label() -> String {
    #[cfg(windows)]
    {
        "Windows 凭据管理器".to_string()
    }
    #[cfg(not(windows))]
    {
        "系统钥匙串".to_string()
    }
}

pub fn collect_credential_status() -> Result<Vec<CredentialKeyStatus>, String> {
    let mut keys: Vec<(String, String)> = Vec::new();
    let root =
        unified_config::read_full_value().unwrap_or(toml::Value::Table(toml::map::Map::new()));
    if let Some(tenants) = root.get("tenants").and_then(|v| v.as_table()) {
        for (tenant_id, tenant) in tenants {
            if tenant.get("aws").and_then(|v| v.as_table()).is_some() {
                keys.push((
                    format!("ec2/{tenant_id}/secret_access_key"),
                    format!("EC2 {tenant_id} Secret Key"),
                ));
                keys.push((
                    format!("ec2/{tenant_id}/session_token"),
                    format!("EC2 {tenant_id} Session Token"),
                ));
            }
        }
    }
    if root.get("llm").is_some() {
        keys.push(("llm/api_key".to_string(), "LLM API Key".to_string()));
    }
    if root.get("general").is_some() {
        keys.push((
            "general/mcp_auth_token".to_string(),
            "MCP Auth Token".to_string(),
        ));
    }
    if let Some(env) = root.get("env").and_then(|v| v.as_table()) {
        for (project_id, section) in env {
            let secret_vars: Vec<String> = section
                .get("secret_vars")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            if let Some(profiles) = section.get("profiles").and_then(|v| v.as_table()) {
                for profile_id in profiles.keys() {
                    for var in &secret_vars {
                        keys.push((
                            crate::secrets::env_credential_key(project_id, profile_id, var),
                            format!("Env {project_id}/{profile_id}/{var}"),
                        ));
                    }
                }
            }
        }
    }

    Ok(keys
        .into_iter()
        .map(|(key, label)| CredentialKeyStatus {
            stored: secrets::get(&key).is_some(),
            key,
            label,
        })
        .collect())
}

async fn probe_network_online() -> Option<bool> {
    let client = crate::http_client::shared().ok()?;
    client
        .get("https://aws.amazon.com")
        .timeout(std::time::Duration::from_secs(3))
        .send()
        .await
        .map(|r| r.status().is_success())
        .ok()
}

fn mcp_is_running(app: &AppHandle) -> bool {
    app.try_state::<crate::McpState>()
        .map(|s| s.shutdown_tx.lock().map(|g| g.is_some()).unwrap_or(false))
        .unwrap_or(false)
}

pub async fn build_health_status(app: &AppHandle) -> Result<HealthStatusDto, String> {
    let settings = load_general_settings();
    let cfg_dir = config_dir();
    let creds = collect_credential_status()?;
    let stored = creds.iter().filter(|c| c.stored).count() as u32;
    let total = creds.len() as u32;
    let ec2_tenant_count = unified_config::read_full_value()
        .ok()
        .and_then(|r| r.get("tenants").and_then(|t| t.as_table()).map(|t| t.len()))
        .unwrap_or(0) as u32;
    let network_online = probe_network_online().await;
    // keyring 4 的 store_status 会给出平台钥匙串初始化结果（与取/存凭据共用同一次初始化）。
    let credential_store = secrets::health();

    let mut checks = Vec::new();
    checks.push(HealthCheckItem {
        id: "config_dir".into(),
        label: "配置目录".into(),
        status: if cfg_dir.is_dir() { "ok" } else { "error" }.into(),
        detail: cfg_dir.display().to_string(),
    });
    checks.push(HealthCheckItem {
        id: "credential_manager".into(),
        label: credential_manager_label(),
        status: if credential_store.is_err() {
            "error"
        } else if total == 0 || stored > 0 {
            "ok"
        } else {
            "warn"
        }
        .into(),
        detail: match &credential_store {
            Ok(()) => format!("已存储 {stored}/{total} 个敏感项"),
            Err(error) => format!("{error}；已存储 {stored}/{total} 个敏感项"),
        },
    });
    checks.push(HealthCheckItem {
        id: "mcp".into(),
        label: "MCP 服务".into(),
        status: if settings.mcp_enabled && mcp_is_running(app) {
            "ok"
        } else if settings.mcp_enabled {
            "warn"
        } else {
            "idle"
        }
        .into(),
        detail: if settings.mcp_enabled {
            format!("端口 {}", settings.mcp_port)
        } else {
            "未启用".into()
        },
    });
    if let Some(online) = network_online {
        checks.push(HealthCheckItem {
            id: "network".into(),
            label: "外网连通".into(),
            status: if online { "ok" } else { "error" }.into(),
            detail: if online {
                "可访问 AWS".into()
            } else {
                "无法访问 AWS（EC2 可能不可用）".into()
            },
        });
    }

    let node = crate::toolchain::detect_node_ecosystem(None);
    let python = crate::toolchain::detect_python_ecosystem(None);
    let toolchain_summary = Some(ToolchainSummaryDto {
        node_available: node.tools.iter().any(|t| t.name == "node" && t.available),
        python_available: !python.python_installs.is_empty(),
        npm_registry: node.effective_registry,
        pypi_index: python.effective_pypi,
    });

    Ok(HealthStatusDto {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        config_dir: cfg_dir.display().to_string(),
        config_dir_exists: cfg_dir.is_dir(),
        close_behavior: settings.close_behavior.clone(),
        autostart_configured: settings.autostart_enabled,
        mcp_enabled: settings.mcp_enabled,
        mcp_running: mcp_is_running(app),
        credential_manager: credential_manager_label(),
        credential_keys_stored: stored,
        credential_keys_total: total,
        ec2_tenant_count,
        network_online,
        toolchain_summary,
        checks,
    })
}

pub async fn write_diagnostic_bundle(
    output_path: &Path,
    app: &AppHandle,
) -> Result<String, String> {
    let health = build_health_status(app).await?;
    let health_json = serde_json::to_string_pretty(&health).map_err(|e| e.to_string())?;
    let creds = collect_credential_status()?;
    let creds_json = serde_json::to_string_pretty(&creds).map_err(|e| e.to_string())?;
    let logs = audit::read_operation_logs(200).unwrap_or_default();
    let logs_json = serde_json::to_string_pretty(&logs).map_err(|e| e.to_string())?;

    let file = File::create(output_path).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    zip.start_file("health.json", opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(health_json.as_bytes())
        .map_err(|e| e.to_string())?;

    zip.start_file("credentials-status.json", opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(creds_json.as_bytes())
        .map_err(|e| e.to_string())?;

    zip.start_file("operations-recent.json", opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(logs_json.as_bytes())
        .map_err(|e| e.to_string())?;
    zip.start_file("task-diagnostics-status.json", opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        &serde_json::to_vec_pretty(&crate::task_manager::task_diagnostics_status())
            .map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;

    let mut root =
        unified_config::read_full_value().unwrap_or(toml::Value::Table(toml::map::Map::new()));
    crate::secrets::scrub_root(&mut root);
    let config_text = toml::to_string_pretty(&root).map_err(|e| e.to_string())?;
    zip.start_file("config-redacted.toml", opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(config_text.as_bytes())
        .map_err(|e| e.to_string())?;

    let logs_dir = config_dir().join("logs");
    if logs_dir.is_dir() {
        for entry in fs::read_dir(&logs_dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let mut buf = Vec::new();
            File::open(entry.path())
                .and_then(|mut f| f.read_to_end(&mut buf))
                .map_err(|e| e.to_string())?;
            zip.start_file(format!("logs/{name}"), opts)
                .map_err(|e| e.to_string())?;
            zip.write_all(&buf).map_err(|e| e.to_string())?;
        }
    }

    // Whitelist the bounded task metadata logs; never traverse arbitrary diagnostic attachments.
    for name in ["tasks.jsonl", "tasks.1.jsonl", "tasks.2.jsonl"] {
        let path = config_dir().join("diagnostics").join(name);
        if !path.is_file() {
            continue;
        }
        let mut bytes = Vec::new();
        File::open(path)
            .and_then(|file| file.take(1024 * 1024 + 1).read_to_end(&mut bytes))
            .map_err(|e| e.to_string())?;
        if bytes.len() > 1024 * 1024 {
            return Err("任务诊断文件超过大小限制".into());
        }
        zip.start_file(format!("diagnostics/{name}"), opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(&bytes).map_err(|e| e.to_string())?;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(output_path.display().to_string())
}

pub fn nav_links_for_jump_list() -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Ok(groups) = crate::commands::load_nav_config() {
        for group in groups {
            for link in group.links {
                if out.len() >= 5 {
                    return out;
                }
                out.push((link.label, link.url));
            }
        }
    }
    out
}

#[tauri::command]
pub fn list_operation_logs(
    limit: Option<usize>,
) -> Result<Vec<AuditLogEntry>, crate::error::AppError> {
    list_operation_logs_cmd_inner(limit).map_err(crate::error::AppError::Internal)
}
fn list_operation_logs_cmd_inner(limit: Option<usize>) -> Result<Vec<AuditLogEntry>, String> {
    audit::read_operation_logs(limit.unwrap_or(100))
}

#[tauri::command]
pub fn get_credential_status() -> Result<Vec<CredentialKeyStatus>, crate::error::AppError> {
    get_credential_status_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn get_credential_status_cmd_inner() -> Result<Vec<CredentialKeyStatus>, String> {
    collect_credential_status()
}

#[tauri::command]
pub async fn get_health_status(app: AppHandle) -> Result<HealthStatusDto, crate::error::AppError> {
    get_health_status_cmd_inner(app)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn get_health_status_cmd_inner(app: AppHandle) -> Result<HealthStatusDto, String> {
    build_health_status(&app).await
}

#[tauri::command]
pub async fn export_diagnostic_bundle(
    app: AppHandle,
    path: String,
) -> Result<String, crate::error::AppError> {
    export_diagnostic_bundle_cmd_inner(app, path)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn export_diagnostic_bundle_cmd_inner(
    app: AppHandle,
    path: String,
) -> Result<String, String> {
    write_diagnostic_bundle(Path::new(&path), &app).await
}

pub fn nav_links_for_jump_list_internal() -> Result<Vec<(String, String)>, String> {
    Ok(nav_links_for_jump_list())
}

#[tauri::command]
pub fn refresh_windows_jump_list() -> Result<(), crate::error::AppError> {
    refresh_windows_jump_list_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn refresh_windows_jump_list_cmd_inner() -> Result<(), String> {
    let extra: Vec<(String, String)> = nav_links_for_jump_list();
    let refs: Vec<(&str, &str)> = extra
        .iter()
        .map(|(t, u)| (t.as_str(), u.as_str()))
        .collect();
    crate::platform::refresh_jump_list(&refs)
}

#[tauri::command]
pub fn consume_startup_navigation() -> Result<Option<String>, crate::error::AppError> {
    consume_startup_navigation_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn consume_startup_navigation_cmd_inner() -> Result<Option<String>, String> {
    Ok(crate::startup_nav::take_pending_path())
}

#[tauri::command]
pub fn consume_startup_open_url() -> Result<Option<String>, crate::error::AppError> {
    consume_startup_open_url_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn consume_startup_open_url_cmd_inner() -> Result<Option<String>, String> {
    Ok(crate::startup_nav::take_pending_open_url())
}
