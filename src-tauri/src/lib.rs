use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

mod paths;
mod audit;
mod ec2_model;
mod config;
mod ec2;
mod llm;
mod chat;
mod translate;
mod quotation;
mod webstack_mirror;

pub use ec2::{InstanceDetail, InstanceRow};
pub use ec2_model::{AwsCredsDto, MachineDto, TenantDto};

use crate::audit::audit_log;
use crate::paths::{
    config_dir, ec2_config_path, general_config_path, llm_config_path, nav_config_path,
    network_config_path, proxy_config_path, translate_config_path,
};

#[tauri::command]
fn quote_get_settings() -> Result<quotation::QuoteSettings, String> {
    quotation::get_settings()
}

#[tauri::command]
fn quote_save_settings(cfg: quotation::QuoteSettings) -> Result<(), String> {
    quotation::save_settings(&cfg)
}

#[tauri::command]
fn quote_list() -> Result<Vec<quotation::QuoteListItem>, String> {
    quotation::list_quotes()
}

#[tauri::command]
fn quote_create(input: quotation::QuoteCreateInput) -> Result<quotation::QuoteDetail, String> {
    quotation::create_quote(input)
}

#[tauri::command]
fn quote_get(quote_id: String) -> Result<quotation::QuoteDetail, String> {
    quotation::get_quote(&quote_id)
}

#[tauri::command]
fn quote_update_meta(input: quotation::QuoteUpdateMetaInput) -> Result<quotation::QuoteDetail, String> {
    quotation::update_quote_meta(input)
}

#[tauri::command]
fn quote_save_sheet(input: quotation::QuoteSaveSheetInput) -> Result<quotation::QuoteDetail, String> {
    quotation::save_quote_sheet(input)
}

#[tauri::command]
fn quote_delete(quote_id: String) -> Result<(), String> {
    quotation::delete_quote(&quote_id)
}

#[tauri::command]
fn quote_export_excel(quote_id: String, language: String, target_path: Option<String>) -> Result<String, String> {
    quotation::export_quote_excel(&quote_id, &language, target_path.as_deref())
}

#[tauri::command]
fn quote_import_from_excel(path: String, meta: quotation::QuoteImportMetaInput) -> Result<quotation::QuoteDetail, String> {
    quotation::import_quote_excel(&path, meta)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeneralSettings {
    pub close_behavior: String,    // "to_tray" | "exit"
    pub autostart_enabled: bool,
    pub start_minimized: bool,
    /// 外观主题模式：light | dark | system
    #[serde(default = "default_theme_mode")]
    pub theme_mode: String,
    /// MCP 服务是否启用
    #[serde(default)]
    pub mcp_enabled: bool,
    /// MCP 服务监听端口，默认 12806
    #[serde(default = "default_mcp_port")]
    pub mcp_port: u16,
    /// 对外暴露的 MCP 工具 ID 列表；空或未设置时表示全部启用。与旧版兼容：若未设置则用 mcp_tools_ec2/network/proxy 推导
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_tool_ids: Option<Vec<String>>,
    /// 已废弃，仅用于读取旧配置后推导 mcp_tool_ids
    #[serde(default = "default_true")]
    pub mcp_tools_ec2: bool,
    #[serde(default = "default_true")]
    pub mcp_tools_network: bool,
    #[serde(default = "default_true")]
    pub mcp_tools_proxy: bool,
    /// MCP 鉴权：非空时要求客户端在请求头或 query 中携带此 token
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_auth_token: Option<String>,
    /// 在线导航镜像 YAML 源（建议使用 raw.githubusercontent.com 等直链）
    #[serde(default = "default_webstack_mirror_url")]
    pub webstack_mirror_url: String,
    /// 自动同步间隔（分钟），0 表示仅手动同步
    #[serde(default)]
    pub webstack_sync_interval_minutes: u32,
}

fn default_mcp_port() -> u16 {
    12806
}
fn default_true() -> bool {
    true
}

fn default_theme_mode() -> String {
    "system".to_string()
}

fn default_webstack_mirror_url() -> String {
    "https://raw.githubusercontent.com/Bye-lemon/Navi/main/exampleSite/data/webstack.yml".to_string()
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            close_behavior: "to_tray".to_string(),
            autostart_enabled: false,
            start_minimized: false,
            theme_mode: default_theme_mode(),
            mcp_enabled: false,
            mcp_port: 12806,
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

/// 返回当前生效的 MCP 工具 ID 列表（用于 MCP 与前端）；兼容旧配置
pub fn effective_mcp_tool_ids(settings: &GeneralSettings) -> Vec<String> {
    if let Some(ref ids) = settings.mcp_tool_ids {
        if ids.is_empty() {
            return mcp::ALL_MCP_TOOL_IDS.iter().map(|s| (*s).to_string()).collect();
        }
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
    if out.is_empty() {
        out = mcp::ALL_MCP_TOOL_IDS.iter().map(|s| (*s).to_string()).collect();
    }
    out
}

fn load_general_settings() -> GeneralSettings {
    let path = general_config_path();
    let s = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(_) => return GeneralSettings::default(),
    };
    toml::from_str(&s).unwrap_or_else(|_| GeneralSettings::default())
}

fn save_general_settings(cfg: &GeneralSettings) -> Result<(), String> {
    let path = general_config_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let s = toml::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    let res = std::fs::write(&path, s).map_err(|e| e.to_string());
    match &res {
        Ok(()) => {
            audit_log(
                "save_general_settings",
                json!({
                    "path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "save_general_settings",
                json!({
                    "path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NavLinkDto {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NavGroupDto {
    pub name: String,
    pub links: Vec<NavLinkDto>,
}

/// 网络配置（与 docs/配置/network.md 一致）
#[derive(Debug, Serialize, Deserialize)]
pub struct NetworkConfigDto {
    pub default_interface: String,
    pub profiles: Vec<NetworkProfileDto>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NetworkProfileDto {
    pub profile_id: String,
    pub name: String,
    pub mode: String, // "dhcp" | "static"
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ip: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub mask: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub gateway: String,
    /// "auto" 或 DNS 列表的 JSON 字符串（前端解析）
    pub dns_display: String,
}

#[tauri::command]
fn get_config_dir() -> String {
    config_dir().to_string_lossy().to_string()
}

#[tauri::command]
fn load_ec2_config() -> Result<Vec<TenantDto>, String> {
    config::load_ec2_config(&ec2_config_path()).map_err(|e| e.to_string())
}

#[tauri::command]
fn load_webstack_mirror_cache() -> Result<webstack_mirror::WebstackMirrorPayloadDto, String> {
    webstack_mirror::load_webstack_mirror_cache()
}

#[tauri::command]
async fn sync_webstack_mirror() -> Result<webstack_mirror::WebstackMirrorPayloadDto, String> {
    let url = load_general_settings().webstack_mirror_url.clone();
    webstack_mirror::sync_webstack_mirror_from_url(&url).await
}

#[tauri::command]
async fn cache_webstack_logo(url: String) -> Result<String, String> {
    webstack_mirror::cache_webstack_logo_url(&url).await
}

#[tauri::command]
fn load_nav_config() -> Result<Vec<NavGroupDto>, String> {
    let path = nav_config_path();
    if !path.exists() {
        return Ok(default_nav_groups());
    }
    let s = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let raw: NavConfigToml = toml::from_str(&s).map_err(|e| e.to_string())?;
    Ok(raw.groups.unwrap_or_default())
}

#[tauri::command]
fn load_network_config() -> Result<NetworkConfigDto, String> {
    network::load_network_config(&network_config_path()).map_err(|e| e.to_string())
}

/// 供 main 调用的“仅应用网络并退出”入口；写结果到 result_path 后 exit(0)
pub fn run_apply_network_and_exit(
    profile_id: String,
    result_path: std::path::PathBuf,
    interface_override: Option<String>,
) {
    let iface = interface_override.as_deref();
    let res = network::apply_profile(&network_config_path(), &profile_id, iface);
    let line = match &res {
        Ok(msg) => format!("OK:{}", msg),
        Err(e) => format!("ERR:{}", e),
    };
    let _ = std::fs::write(&result_path, line);
    std::process::exit(0);
}

#[tauri::command]
fn list_network_interfaces() -> Result<Vec<String>, String> {
    network::list_network_interfaces()
}

/// 应用指定 profile（需在界面选择网卡；Windows 自动请求管理员）
/// 在独立线程中执行，避免阻塞 UI
#[tauri::command]
async fn apply_network_profile(profile_id: String, interface_override: Option<String>) -> Result<String, String> {
    let profile_id_clone = profile_id.clone();
    let interface_override_clone = interface_override.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        return apply_network_profile_windows(&profile_id_clone, interface_override_clone.as_deref());
        #[cfg(not(target_os = "windows"))]
        return network::apply_profile(
            &network_config_path(),
            &profile_id_clone,
            interface_override_clone.as_deref(),
        );
    })
    .await;
    let outcome = match result {
        Ok(Ok(msg)) => Ok(msg),
        Ok(Err(e)) => Err(e),
        Err(je) => Err(je.to_string()),
    };
    match &outcome {
        Ok(msg) => {
            audit_log(
                "apply_network_profile",
                json!({
                    "profile_id": profile_id,
                    "interface_override": interface_override,
                    "status": "ok",
                    "message": msg,
                }),
            );
        }
        Err(err) => {
            audit_log(
                "apply_network_profile",
                json!({
                    "profile_id": profile_id,
                    "interface_override": interface_override,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    outcome
}

#[cfg(target_os = "windows")]
fn apply_network_profile_windows(profile_id: &str, interface_override: Option<&str>) -> Result<String, String> {
    use std::io::Read;
    use std::process::Command;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let result_path = std::env::temp_dir().join("lml-tool-apply-result.txt");
    let _ = std::fs::remove_file(&result_path);
    let exe_esc = exe.to_string_lossy().replace('\'', "''");
    let result_esc = result_path.to_string_lossy().replace('\'', "''");
    let pid_esc = profile_id.replace('\'', "''");
    let iface_esc = interface_override.map(|i| i.replace('\'', "''")).unwrap_or_default();
    let script = format!(
        r#"$exe = '{exe_esc}'
$result = '{result_esc}'
$profileId = '{pid_esc}'
$iface = '{iface_esc}'
$argList = @('--apply-network-profile='+$profileId,'--result-file='+$result)
if ($iface -ne '') {{ $argList += '--interface='+$iface }}
Start-Process -FilePath $exe -ArgumentList $argList -Verb RunAs -Wait
"#,
        exe_esc = exe_esc,
        result_esc = result_esc,
        pid_esc = pid_esc,
        iface_esc = iface_esc
    );
    let script_path = std::env::temp_dir().join("lml-tool-apply-elevate.ps1");
    std::fs::write(&script_path, script).map_err(|e| e.to_string())?;
    let out = Command::new("powershell")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script_path.to_string_lossy().as_ref(),
        ])
        .output()
        .map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&script_path);
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!(
            "请求管理员权限失败或已取消。请确认 UAC 弹窗中点「是」。若仍失败，请以管理员身份运行本程序后再试。{}",
            if stderr.trim().is_empty() {
                String::new()
            } else {
                format!(" 详情: {}", stderr.trim())
            }
        ));
    }
    match std::fs::File::open(&result_path) {
        Ok(mut f) => {
            let mut content = String::new();
            let _ = f.read_to_string(&mut content);
            let _ = std::fs::remove_file(&result_path);
            let content = content.trim();
            if let Some(msg) = content.strip_prefix("OK:") {
                return Ok(msg.to_string());
            }
            if let Some(msg) = content.strip_prefix("ERR:") {
                return Err(msg.to_string());
            }
            Err("未知返回".to_string())
        }
        Err(_) => Err("未获得管理员权限或已取消 UAC，应用未执行。请重试并点「是」以允许更改。".to_string()),
    }
}

/// 当前进程是否以管理员/root 权限运行（用于网络页提示）
#[tauri::command]
async fn is_process_elevated() -> Result<bool, String> {
    let result = tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        {
            let out = std::process::Command::new("powershell")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "(New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
                ])
                .output();
            match out {
                Ok(o) => {
                    let stdout = String::from_utf8_lossy(&o.stdout);
                    Ok(stdout.trim().eq_ignore_ascii_case("true"))
                }
                Err(e) => Err(e.to_string()),
            }
        }
        #[cfg(target_os = "linux")]
        {
            let out = std::process::Command::new("sh").args(["-c", "id -u"]).output();
            match out {
                Ok(o) if o.status.success() => {
                    let stdout = String::from_utf8_lossy(&o.stdout);
                    Ok(stdout.trim() == "0")
                }
                _ => Ok(false),
            }
        }
        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        {
            Ok(false)
        }
    })
    .await;
    match result {
        Ok(Ok(b)) => Ok(b),
        Ok(Err(e)) => Err(e),
        Err(je) => Err(je.to_string()),
    }
}

#[tauri::command]
fn load_proxy_config() -> Result<proxy::ProxyConfigDto, String> {
    proxy::load_proxy_config(&proxy_config_path()).map_err(|e| e.to_string())
}

#[tauri::command]
fn apply_proxy_profile(profile_id: String) -> Result<String, String> {
    let res = proxy::apply_proxy_profile(&proxy_config_path(), &profile_id);
    match &res {
        Ok(msg) => {
            audit_log(
                "apply_proxy_profile",
                json!({
                    "profile_id": profile_id,
                    "status": "ok",
                    "message": msg,
                }),
            );
        }
        Err(err) => {
            audit_log(
                "apply_proxy_profile",
                json!({
                    "profile_id": profile_id,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
fn disable_proxy() -> Result<String, String> {
    let res = proxy::disable_proxy();
    match &res {
        Ok(msg) => {
            audit_log(
                "disable_proxy",
                json!({
                    "status": "ok",
                    "message": msg,
                }),
            );
        }
        Err(err) => {
            audit_log(
                "disable_proxy",
                json!({
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
fn get_current_proxy_state() -> Result<proxy::CurrentProxyStateDto, String> {
    proxy::get_current_proxy_state()
}

fn default_nav_groups() -> Vec<NavGroupDto> {
    vec![NavGroupDto {
        name: "常用".to_string(),
        links: vec![
            NavLinkDto { label: "Google".to_string(), url: "https://www.google.com".to_string() },
            NavLinkDto { label: "GitHub".to_string(), url: "https://github.com".to_string() },
            NavLinkDto { label: "Wikipedia".to_string(), url: "https://zh.wikipedia.org".to_string() },
        ],
    }]
}

#[derive(Debug, Deserialize)]
struct NavConfigToml {
    groups: Option<Vec<NavGroupDto>>,
}

mod network;
mod mcp;
mod proxy;
pub mod cli;

#[tauri::command]
async fn get_ec2_instance_detail(tenant_id: String, instance_id: String) -> Result<InstanceDetail, String> {
    let res = ec2::get_ec2_instance_detail_impl(tenant_id.clone(), instance_id.clone()).await;
    if res.is_ok() {
        audit_log(
            "get_ec2_instance_detail",
            json!({
                "tenant_id": tenant_id,
                "instance_id": instance_id,
                "status": "ok",
            }),
        );
    }
    res
}

#[tauri::command]
async fn list_ec2_instances(tenant_id: String) -> Result<Vec<InstanceRow>, String> {
    let res = ec2::list_ec2_instances_impl(tenant_id.clone()).await;
    match &res {
        Ok(rows) => {
            audit_log(
                "list_ec2_instances",
                json!({
                    "tenant_id": tenant_id,
                    "status": "ok",
                    "instance_count": rows.len(),
                }),
            );
        }
        Err(err) => {
            audit_log(
                "list_ec2_instances",
                json!({
                    "tenant_id": tenant_id,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
async fn start_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    let res = ec2::start_ec2_instance_impl(tenant_id.clone(), instance_id.clone()).await;
    match &res {
        Ok(()) => {
            audit_log(
                "start_ec2_instance",
                json!({
                    "tenant_id": tenant_id,
                    "instance_id": instance_id,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "start_ec2_instance",
                json!({
                    "tenant_id": tenant_id,
                    "instance_id": instance_id,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
async fn stop_ec2_instance(tenant_id: String, instance_id: String, force: bool) -> Result<(), String> {
    let res = ec2::stop_ec2_instance_impl(tenant_id.clone(), instance_id.clone(), force).await;
    match &res {
        Ok(()) => {
            audit_log(
                "stop_ec2_instance",
                json!({
                    "tenant_id": tenant_id,
                    "instance_id": instance_id,
                    "force": force,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "stop_ec2_instance",
                json!({
                    "tenant_id": tenant_id,
                    "instance_id": instance_id,
                    "force": force,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
async fn reboot_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    let res = ec2::reboot_ec2_instance_impl(tenant_id.clone(), instance_id.clone()).await;
    match &res {
        Ok(()) => {
            audit_log(
                "reboot_ec2_instance",
                json!({
                    "tenant_id": tenant_id,
                    "instance_id": instance_id,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "reboot_ec2_instance",
                json!({
                    "tenant_id": tenant_id,
                    "instance_id": instance_id,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

/// 允许的配置文件名（防止路径穿越）
const ALLOWED_CONFIG_FILES: &[&str] = &["ec2.toml", "nav.toml", "network.toml", "proxy.toml"];

fn allowed_config_path(name: &str) -> Result<PathBuf, String> {
    if ALLOWED_CONFIG_FILES.contains(&name) {
        Ok(config_dir().join(name))
    } else {
        Err(format!("不允许的配置文件: {}", name))
    }
}

#[tauri::command]
fn init_config_dir() -> Result<String, String> {
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut created = Vec::new();
    for name in ALLOWED_CONFIG_FILES {
        let path = dir.join(name);
        if !path.exists() {
            let content = default_config_content(name);
            std::fs::write(&path, content).map_err(|e| e.to_string())?;
            created.push(*name);
        }
    }
    let msg = if created.is_empty() {
        "配置目录已存在，未创建新文件".to_string()
    } else {
        format!("已创建: {}", created.join(", "))
    };
    audit_log(
        "init_config_dir",
        json!({
            "dir": dir,
            "created": created,
            "message": msg,
        }),
    );
    Ok(msg)
}

#[derive(Debug, Serialize)]
pub struct CliTenantSummary {
    pub tenant_id: String,
    pub alias: String,
    pub region: String,
    pub machine_count: usize,
}

pub fn cli_config_dir() -> PathBuf {
    config_dir()
}

pub fn cli_init_config_dir() -> Result<String, String> {
    init_config_dir()
}

pub fn cli_load_ec2_tenants() -> Result<Vec<CliTenantSummary>, String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    Ok(tenants
        .into_iter()
        .map(|t| CliTenantSummary {
            tenant_id: t.tenant_id,
            alias: t.aws.alias,
            region: t.aws.region,
            machine_count: t.machines.len(),
        })
        .collect())
}

pub async fn cli_list_ec2_instances(tenant_id: String) -> Result<Vec<InstanceRow>, String> {
    ec2::list_ec2_instances_impl(tenant_id).await
}

pub async fn cli_start_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    ec2::start_ec2_instance_impl(tenant_id, instance_id).await
}

pub async fn cli_stop_ec2_instance(tenant_id: String, instance_id: String, force: bool) -> Result<(), String> {
    ec2::stop_ec2_instance_impl(tenant_id, instance_id, force).await
}

pub async fn cli_reboot_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    ec2::reboot_ec2_instance_impl(tenant_id, instance_id).await
}

pub fn cli_list_network_interfaces() -> Result<Vec<String>, String> {
    network::list_network_interfaces()
}

pub fn cli_list_network_profiles() -> Result<Vec<NetworkProfileDto>, String> {
    let cfg = network::load_network_config(&network_config_path()).map_err(|e| e.to_string())?;
    Ok(cfg.profiles)
}

pub fn cli_apply_network_profile(profile_id: String, interface: Option<String>) -> Result<String, String> {
    network::apply_profile(&network_config_path(), &profile_id, interface.as_deref())
}

pub fn cli_list_proxy_profiles() -> Result<Vec<proxy::ProxyProfileDto>, String> {
    let cfg = proxy::load_proxy_config(&proxy_config_path()).map_err(|e| e.to_string())?;
    Ok(cfg.profiles)
}

pub fn cli_apply_proxy_profile(profile_id: String) -> Result<String, String> {
    proxy::apply_proxy_profile(&proxy_config_path(), &profile_id)
}

pub fn cli_disable_proxy() -> Result<String, String> {
    proxy::disable_proxy()
}

pub fn cli_proxy_state() -> Result<proxy::CurrentProxyStateDto, String> {
    proxy::get_current_proxy_state()
}

fn default_config_content(name: &str) -> &'static str {
    match name {
        "ec2.toml" => "# EC2 租户与机器配置，参见项目 EC2 配置规范\n# [tenants]\n# [tenants.xxx]\n# aws = { ... }\n# machines = { ... }\n",
        "nav.toml" => "# 网页导航配置\n# [[groups]]\n# name = \"常用\"\n# [[groups.links]]\n# label = \"Google\"\n# url = \"https://www.google.com\"\n",
        "network.toml" => include_str!("samples/network_full.toml"),
        "proxy.toml" => include_str!("samples/proxy_full.toml"),
        _ => "",
    }
}

#[tauri::command]
fn list_config_files() -> Result<Vec<String>, String> {
    let dir = config_dir();
    let names: Vec<String> = ALLOWED_CONFIG_FILES.iter().map(|s| s.to_string()).collect();
    if !dir.exists() {
        return Ok(names);
    }
    Ok(names)
}

#[tauri::command]
fn read_config_file(name: String) -> Result<String, String> {
    let path = allowed_config_path(&name)?;
    if !path.exists() {
        return Ok(String::new());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_config_file(name: String, content: String) -> Result<(), String> {
    let path = allowed_config_path(&name)?;
    let parent = path.parent().ok_or_else(|| "配置文件路径缺少父目录".to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let res = std::fs::write(&path, content).map_err(|e| e.to_string());
    match &res {
        Ok(()) => {
            audit_log(
                "write_config_file",
                json!({
                    "name": name,
                    "path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "write_config_file",
                json!({
                    "name": name,
                    "path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[derive(Debug, Serialize)]
pub struct ConfigSampleDto {
    pub id: String,
    pub name: String,
    pub for_file: String,
    pub content: String,
}

#[tauri::command]
fn list_config_samples() -> Result<Vec<ConfigSampleDto>, String> {
    Ok(vec![
        ConfigSampleDto {
            id: "network-full".to_string(),
            name: "网络 - 完整示例（多 profile）".to_string(),
            for_file: "network.toml".to_string(),
            content: include_str!("samples/network_full.toml").to_string(),
        },
        ConfigSampleDto {
            id: "ec2-minimal".to_string(),
            name: "EC2 - 最小示例".to_string(),
            for_file: "ec2.toml".to_string(),
            content: include_str!("samples/ec2_minimal.toml").to_string(),
        },
        ConfigSampleDto {
            id: "nav-links".to_string(),
            name: "网页导航 - 常用链接".to_string(),
            for_file: "nav.toml".to_string(),
            content: include_str!("samples/nav_links.toml").to_string(),
        },
        ConfigSampleDto {
            id: "proxy-full".to_string(),
            name: "本地代理 - 示例（多 profile）".to_string(),
            for_file: "proxy.toml".to_string(),
            content: include_str!("samples/proxy_full.toml").to_string(),
        },
    ])
}

#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let res = app
        .opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| e.to_string());
    match &res {
        Ok(()) => {
            audit_log(
                "open_url",
                json!({
                    "url": url,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "open_url",
                json!({
                    "url": url,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

/// 允许 `read_file_as_base64` 读取的 PDF 规范路径（由 `pick_pdf_file` 或 `sync_pdf_read_allowlist` 设置）
#[derive(Clone, Default)]
struct PdfPickAllowlist {
    canonical_path: Arc<Mutex<Option<PathBuf>>>,
}

/// 将路径登记为当前可读的 PDF（需为真实 `.pdf` 文件）。用于插件对话框、拖拽等与 `pick_pdf_file` 并列的入口。
#[tauri::command]
fn sync_pdf_read_allowlist(path: String, allow: tauri::State<'_, PdfPickAllowlist>) -> Result<(), String> {
    let requested = PathBuf::from(path.trim());
    let c = requested
        .canonicalize()
        .map_err(|_| "路径无效或不可访问".to_string())?;
    if !c.is_file() {
        return Err("路径不是文件".to_string());
    }
    let ext = c
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext != "pdf" {
        return Err("仅支持 .pdf 文件".to_string());
    }
    let mut g = allow
        .canonical_path
        .lock()
        .map_err(|_| "内部锁错误".to_string())?;
    *g = Some(c);
    Ok(())
}

/// 读取本地文件为 base64，供 PDF 查看器使用。**仅允许读取已登记且路径一致的 PDF**（见 `sync_pdf_read_allowlist` / `pick_pdf_file`）。
#[tauri::command]
fn read_file_as_base64(path: String, allow: tauri::State<'_, PdfPickAllowlist>) -> Result<String, String> {
    const MAX_BYTES: u64 = 64 * 1024 * 1024;
    let requested = PathBuf::from(path.trim());
    let requested_canon = requested
        .canonicalize()
        .map_err(|_| "路径无效或不可访问".to_string())?;
    if !requested_canon.is_file() {
        return Err("路径不是文件".to_string());
    }
    let allowed = allow
        .canonical_path
        .lock()
        .map_err(|_| "内部锁错误".to_string())?;
    let expect = allowed
        .as_ref()
        .ok_or_else(|| "请先在应用内通过「选择 PDF」选定文件后再读取".to_string())?;
    if *expect != requested_canon {
        return Err("只能读取最近一次通过本应用选中的 PDF 文件".to_string());
    }
    let len = std::fs::metadata(&requested_canon)
        .map_err(|e| e.to_string())?
        .len();
    if len > MAX_BYTES {
        return Err(format!("文件过大（超过 {} MB）", MAX_BYTES / 1024 / 1024));
    }
    let bytes = std::fs::read(&requested_canon).map_err(|e| e.to_string())?;
    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

#[tauri::command]
fn get_general_settings() -> Result<GeneralSettings, String> {
    Ok(load_general_settings())
}

#[tauri::command]
fn update_general_settings(cfg: GeneralSettings) -> Result<(), String> {
    let res = save_general_settings(&cfg);
    match &res {
        Ok(()) => {
            audit_log(
                "update_general_settings",
                json!({
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "update_general_settings",
                json!({
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    audit_log("quit_app", json!({ "reason": "user_initiated" }));
    app.exit(0);
}

/// MCP 服务运行时状态：用于不重启应用即可启停
pub struct McpState {
    /// 发送后当前 MCP 服务循环会退出
    pub shutdown_tx: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
}

impl Default for McpState {
    fn default() -> Self {
        Self {
            shutdown_tx: Mutex::new(None),
        }
    }
}

/// 内部：根据当前已写入的通用设置重启 MCP 服务（仅做启停与 spawn，不写盘）
fn do_restart_mcp_server(state: &McpState) -> Result<(), String> {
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
            // 给旧进程一点时间释放端口，减少 bind 失败或“未响应”感
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
            if let Err(e) = mcp::run_server(s, rx).await {
                eprintln!("MCP server error: {}", e);
            }
        });
    }

    Ok(())
}

/// 根据当前通用设置重启 MCP 服务（启停/端口/工具变更立即生效）；不自动写入任何智能体配置
#[tauri::command]
fn restart_mcp_server(state: tauri::State<McpState>) -> Result<(), String> {
    let res = do_restart_mcp_server(&state);
    match &res {
        Ok(()) => {
            audit_log(
                "restart_mcp_server",
                json!({
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "restart_mcp_server",
                json!({
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

/// 保存通用设置并重启 MCP（写盘在后台执行，不阻塞 UI）
#[tauri::command]
async fn save_mcp_settings_and_restart(
    state: tauri::State<'_, McpState>,
    cfg: GeneralSettings,
) -> Result<(), String> {
    let cfg = std::sync::Arc::new(cfg);
    let cfg_clone = std::sync::Arc::clone(&cfg);
    let save_res = tauri::async_runtime::spawn_blocking(move || save_general_settings(cfg_clone.as_ref()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string());
    if let Err(err) = &save_res {
        audit_log(
            "save_mcp_settings",
            json!({
                "status": "error",
                "error": err,
            }),
        );
        return save_res;
    }
    let restart_res = do_restart_mcp_server(&state);
    match &restart_res {
        Ok(()) => {
            audit_log(
                "save_mcp_settings_and_restart",
                json!({
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "save_mcp_settings_and_restart",
                json!({
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    restart_res
}

/// 一键集成：支持的智能体及其配置路径（按当前端口写入/移除 lml-tool）
#[derive(Debug, Serialize)]
pub struct IntegrationTargetDto {
    pub id: String,
    pub name: String,
    /// 配置文件绝对路径
    pub config_path: String,
    /// 当前是否已集成（配置里包含 lml-tool）
    pub integrated: bool,
}

#[derive(Debug, Serialize)]
pub struct SkillIntegrationTargetDto {
    pub id: String,
    pub name: String,
    /// Skill 文件绝对路径
    pub skill_path: String,
    /// 当前是否已集成（文件存在且包含 lml-cli Skill 标识）
    pub integrated: bool,
}

const LML_SKILL_SENTINEL: &str = "# lml-cli Skill";

fn integration_targets(_port: u16) -> Vec<(String, String, PathBuf)> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        out.push((
            "cursor".to_string(),
            "Cursor".to_string(),
            home.join(".cursor").join("mcp.json"),
        ));
    }
    #[cfg(target_os = "windows")]
    if let Some(config) = dirs::config_dir() {
        out.push((
            "claude_desktop".to_string(),
            "Claude Desktop".to_string(),
            config.join("Claude").join("claude_desktop_config.json"),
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
        ));
    }
    out
}

/// 读取配置文件中是否已包含 lml-tool
fn integration_check(path: &std::path::Path) -> bool {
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
    let servers = root.get("mcpServers").and_then(|v| v.as_object());
    match servers {
        Some(m) => m.contains_key("lml-tool"),
        None => false,
    }
}

/// 向指定智能体配置文件追加/更新 lml-tool 条目（保留原有内容）；若提供 auth_token 则写入 headers 供客户端鉴权
fn integration_apply_to_path(
    path: &std::path::Path,
    port: u16,
    auth_token: Option<&str>,
) -> Result<(), String> {
    let url = format!("http://127.0.0.1:{}", port);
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
    entry.insert("url".to_string(), serde_json::Value::String(url));
    if let Some(t) = auth_token {
        if !t.is_empty() {
            entry.insert(
                "headers".to_string(),
                serde_json::json!({ "Authorization": format!("Bearer {}", t) }),
            );
        }
    }
    servers.insert("lml-tool".to_string(), serde_json::Value::Object(entry));
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

/// 从指定配置文件仅移除 lml-tool 条目（不改动其他键）
fn integration_remove_from_path(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut root: serde_json::Value = serde_json::from_str(&s).map_err(|e| e.to_string())?;
    let obj = root.as_object_mut().ok_or("配置不是对象")?;
    if let Some(servers) = obj.get_mut("mcpServers").and_then(|v| v.as_object_mut()) {
        servers.remove("lml-tool");
    }
    let body = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())?;
    Ok(())
}

fn skill_integration_targets() -> Vec<(String, String, PathBuf)> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        out.push((
            "cursor_skill".to_string(),
            "Cursor（Skill）".to_string(),
            home.join(".cursor").join("skills").join("lml-cli").join("SKILL.md"),
        ));
        out.push((
            "codex_skill".to_string(),
            "Codex（技能）".to_string(),
            home.join(".codex").join("skills").join("lml-cli").join("SKILL.md"),
        ));
    }
    out
}

fn lml_cli_skill_template() -> &'static str {
    include_str!("samples/lml_cli_skill.md")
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

#[tauri::command]
fn get_integration_targets() -> Result<Vec<IntegrationTargetDto>, String> {
    let settings = load_general_settings();
    let port = settings.mcp_port;
    let targets = integration_targets(port);
    let mut out = Vec::new();
    for (id, name, path) in targets {
        let integrated = integration_check(&path);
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
fn get_skill_integration_targets() -> Result<Vec<SkillIntegrationTargetDto>, String> {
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
fn integration_apply(agent_id: String) -> Result<(), String> {
    let settings = load_general_settings();
    let port = settings.mcp_port;
    let auth_token = settings.mcp_auth_token.as_deref();
    let targets = integration_targets(port);
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| "未知智能体".to_string())?;
    let res = integration_apply_to_path(&path, port, auth_token);
    match &res {
        Ok(()) => {
            audit_log(
                "integration_apply",
                json!({
                    "agent_id": agent_id,
                    "config_path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "integration_apply",
                json!({
                    "agent_id": agent_id,
                    "config_path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
fn integration_remove(agent_id: String) -> Result<(), String> {
    let settings = load_general_settings();
    let _ = settings;
    let targets = integration_targets(0);
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| "未知智能体".to_string())?;
    let res = integration_remove_from_path(&path);
    match &res {
        Ok(()) => {
            audit_log(
                "integration_remove",
                json!({
                    "agent_id": agent_id,
                    "config_path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "integration_remove",
                json!({
                    "agent_id": agent_id,
                    "config_path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
fn skill_integration_apply(agent_id: String) -> Result<(), String> {
    let targets = skill_integration_targets();
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| "未知智能体".to_string())?;

    // 兼容旧版本：如果用户之前集成过 Cursor rules 版本，顺便清掉，避免残留干扰。
    if agent_id == "cursor_skill" {
        if let Some(p) = legacy_cursor_rule_path() {
            let _ = std::fs::remove_file(p);
        }
    }
    let res = skill_integration_apply_to_path(&path);
    match &res {
        Ok(()) => {
            audit_log(
                "skill_integration_apply",
                json!({
                    "agent_id": agent_id,
                    "skill_path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "skill_integration_apply",
                json!({
                    "agent_id": agent_id,
                    "skill_path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
fn skill_integration_remove(agent_id: String) -> Result<(), String> {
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
        Ok(()) => {
            audit_log(
                "skill_integration_remove",
                json!({
                    "agent_id": agent_id,
                    "skill_path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "skill_integration_remove",
                json!({
                    "agent_id": agent_id,
                    "skill_path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

/// 返回当前 MCP 是否启用（供托盘等显示）
#[tauri::command]
fn get_mcp_enabled() -> Result<bool, String> {
    Ok(load_general_settings().mcp_enabled)
}

/// 切换 MCP 开关并重启服务（供托盘「切换 MCP」使用）
#[tauri::command]
fn toggle_mcp_server(state: tauri::State<McpState>) -> Result<bool, String> {
    let mut settings = load_general_settings();
    settings.mcp_enabled = !settings.mcp_enabled;
    if let Err(err) = save_general_settings(&settings).map_err(|e| e.to_string()) {
        audit_log(
            "toggle_mcp_server",
            json!({
                "enabled": settings.mcp_enabled,
                "status": "error",
                "error": err,
            }),
        );
        return Err(err);
    }
    let enabled = settings.mcp_enabled;
    let restart_res = restart_mcp_server(state);
    match &restart_res {
        Ok(()) => {
            audit_log(
                "toggle_mcp_server",
                json!({
                    "enabled": enabled,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "toggle_mcp_server",
                json!({
                    "enabled": enabled,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    restart_res.map(|_| enabled)
}

/// 生成新的 MCP 鉴权 token 并写入配置，返回新 token（仅此次明文返回，请妥善复制后保存）
#[tauri::command]
fn generate_mcp_auth_token() -> Result<String, String> {
    use base64::Engine;
    let mut buf = [0u8; 24];
    getrandom::getrandom(&mut buf).map_err(|e| e.to_string())?;
    let token = base64::engine::general_purpose::STANDARD.encode(&buf);
    let mut settings = load_general_settings();
    settings.mcp_auth_token = Some(token.clone());
    let res = save_general_settings(&settings).map_err(|e| e.to_string());
    match &res {
        Ok(()) => {
            audit_log(
                "generate_mcp_auth_token",
                json!({
                    "status": "ok",
                }),
            );
            Ok(token)
        }
        Err(err) => {
            audit_log(
                "generate_mcp_auth_token",
                json!({
                    "status": "error",
                    "error": err,
                }),
            );
            Err(err.clone())
        }
    }
}

/// 返回 MCP 工具分类与每个工具的 id/名称/描述，供设置页子 tab 渲染
#[tauri::command]
fn get_mcp_tool_categories() -> Vec<McpToolCategory> {
    vec![
        McpToolCategory {
            id: "ec2".to_string(),
            label: "EC2".to_string(),
            tools: vec![
                McpToolItem { id: "ec2_list_tenants".to_string(), name: "列租户".to_string(), description: "列出配置中的租户，用于后续指定 tenant_id".to_string() },
                McpToolItem { id: "ec2_list_instances".to_string(), name: "列实例".to_string(), description: "列出指定租户下的实例状态、类型、IP".to_string() },
                McpToolItem { id: "ec2_start_instance".to_string(), name: "开机".to_string(), description: "启动指定 EC2 实例".to_string() },
                McpToolItem { id: "ec2_stop_instance".to_string(), name: "关机".to_string(), description: "停止实例，可选强制".to_string() },
                McpToolItem { id: "ec2_reboot_instance".to_string(), name: "重启".to_string(), description: "重启指定 EC2 实例".to_string() },
            ],
        },
        McpToolCategory {
            id: "network".to_string(),
            label: "网卡".to_string(),
            tools: vec![
                McpToolItem { id: "network_list_interfaces".to_string(), name: "列网卡".to_string(), description: "本机网卡接口名称列表".to_string() },
                McpToolItem { id: "network_list_profiles".to_string(), name: "列 profile".to_string(), description: "网络配置 profile（network.toml）".to_string() },
                McpToolItem { id: "network_apply_profile".to_string(), name: "应用 profile".to_string(), description: "应用指定 profile 到指定网卡".to_string() },
            ],
        },
        McpToolCategory {
            id: "proxy".to_string(),
            label: "代理".to_string(),
            tools: vec![
                McpToolItem { id: "proxy_list_profiles".to_string(), name: "列 profile".to_string(), description: "代理配置 profile（proxy.toml）".to_string() },
                McpToolItem { id: "proxy_apply".to_string(), name: "应用代理".to_string(), description: "应用指定代理 profile".to_string() },
                McpToolItem { id: "proxy_disable".to_string(), name: "关闭代理".to_string(), description: "关闭系统代理".to_string() },
                McpToolItem { id: "proxy_get_state".to_string(), name: "当前状态".to_string(), description: "获取当前系统代理状态".to_string() },
            ],
        },
    ]
}

#[derive(Debug, Serialize)]
pub struct McpToolCategory {
    pub id: String,
    pub label: String,
    pub tools: Vec<McpToolItem>,
}

#[derive(Debug, Serialize)]
pub struct McpToolItem {
    pub id: String,
    pub name: String,
    pub description: String,
}

#[tauri::command]
fn show_main_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 打开系统文件选择对话框（PDF），返回用户选择的路径；用于前端 dialog 失效时兜底。成功选择后会更新可供 `read_file_as_base64` 读取的允许路径。
#[tauri::command]
async fn pick_pdf_file(
    app: tauri::AppHandle,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let allow_inner = allow.canonical_path.clone();
    app.dialog()
        .file()
        .add_filter("PDF", &["pdf"])
        .pick_file(move |file| {
            let path = file.map(|p| p.to_string());
            if let Some(ref s) = path {
                if let Ok(canon) = PathBuf::from(s).canonicalize() {
                    if let Ok(mut g) = allow_inner.lock() {
                        *g = Some(canon);
                    }
                }
            }
            let _ = tx.send(path);
        });
    rx.await.map_err(|_| "对话框返回失败".to_string())
}

#[tauri::command]
fn get_llm_settings() -> Result<llm::LlmSettings, String> {
    llm::load_settings()
}

#[tauri::command]
fn get_llm_provider_presets() -> Vec<llm::LlmProviderPreset> {
    llm::get_provider_presets()
}

#[tauri::command]
fn save_llm_settings(cfg: llm::LlmSettings) -> Result<(), String> {
    let path = llm_config_path();
    let res = llm::save_settings(&cfg);
    match &res {
        Ok(()) => {
            audit_log(
                "save_llm_settings",
                json!({
                    "path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "save_llm_settings",
                json!({
                    "path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
fn get_translate_settings() -> Result<translate::TranslateSettings, String> {
    translate::load_translate_settings()
}

#[tauri::command]
fn save_translate_settings(cfg: translate::TranslateSettings) -> Result<(), String> {
    let path = translate_config_path();
    let res = translate::save_translate_settings(&cfg);
    match &res {
        Ok(()) => {
            audit_log(
                "save_translate_settings",
                json!({
                    "path": path,
                    "status": "ok",
                }),
            );
        }
        Err(err) => {
            audit_log(
                "save_translate_settings",
                json!({
                    "path": path,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    res
}

#[tauri::command]
async fn llm_chat(
    provider_id: Option<String>,
    model: Option<String>,
    messages: Vec<llm::ChatMessageDto>,
    json_mode: Option<bool>,
) -> Result<String, String> {
    let settings = llm::load_settings()?;
    llm::chat_completion(
        &settings,
        provider_id,
        model,
        messages,
        json_mode.unwrap_or(false),
    )
    .await
}

#[tauri::command]
async fn llm_test_provider(provider: llm::LlmProvider) -> Result<llm::LlmConnectionTestResult, String> {
    llm::test_provider_connection_detailed(&provider).await
}

#[tauri::command]
fn chat_get_settings() -> Result<chat::ChatSettings, String> {
    chat::load_chat_settings()
}

#[tauri::command]
fn chat_save_settings(cfg: chat::ChatSettings) -> Result<(), String> {
    chat::save_chat_settings(&cfg)
}

#[tauri::command]
fn chat_list_assistants() -> Result<Vec<chat::Assistant>, String> {
    chat::list_assistants()
}

#[tauri::command]
fn chat_create_assistant(input: chat::CreateAssistantInput) -> Result<chat::Assistant, String> {
    chat::create_assistant(input)
}

#[tauri::command]
fn chat_update_assistant(assistant: chat::Assistant) -> Result<chat::Assistant, String> {
    chat::update_assistant(assistant)
}

#[tauri::command]
fn chat_delete_assistant(assistant_id: String) -> Result<(), String> {
    chat::delete_assistant(assistant_id)
}

#[tauri::command]
fn chat_list_topics(assistant_id: Option<String>, include_archived: Option<bool>) -> Result<Vec<chat::Topic>, String> {
    chat::list_topics(assistant_id, include_archived.unwrap_or(false))
}

#[tauri::command]
fn chat_create_topic(input: chat::CreateTopicInput) -> Result<chat::Topic, String> {
    chat::create_topic(input)
}

#[tauri::command]
fn chat_rename_topic(topic_id: String, title: String) -> Result<chat::Topic, String> {
    chat::rename_topic(topic_id, title)
}

#[tauri::command]
fn chat_delete_topic(topic_id: String) -> Result<(), String> {
    chat::delete_topic(topic_id)
}

#[tauri::command]
fn chat_set_topic_archived(topic_id: String, archived: bool) -> Result<chat::Topic, String> {
    chat::set_topic_archived(topic_id, archived)
}

#[tauri::command]
fn chat_set_topic_model_override(topic_id: String, model_override: Option<String>) -> Result<chat::Topic, String> {
    chat::set_topic_model_override(topic_id, model_override)
}

#[tauri::command]
fn chat_clear_topic_messages(topic_id: String, keep_last_n: Option<usize>) -> Result<(), String> {
    chat::clear_topic_messages(topic_id, keep_last_n.unwrap_or(0))
}

#[tauri::command]
fn chat_get_topic_messages(topic_id: String) -> Result<Vec<chat::Message>, String> {
    chat::get_topic_messages(topic_id)
}

#[tauri::command]
fn chat_estimate_tokens(text: String) -> Result<u32, String> {
    Ok(chat::estimate_tokens(text))
}

#[tauri::command]
async fn chat_web_search(query: String, limit: Option<usize>) -> Result<Vec<chat::SearchResultItem>, String> {
    chat::web_search(query, limit.unwrap_or(5)).await
}

#[tauri::command]
fn chat_kb_add_document(title: String, content: String) -> Result<usize, String> {
    chat::kb_add_document(title, content)
}

#[tauri::command]
fn chat_kb_search(query: String, limit: Option<usize>) -> Result<Vec<chat::KnowledgeChunk>, String> {
    chat::kb_search(query, limit.unwrap_or(5))
}

#[tauri::command]
async fn chat_mcp_list_tools() -> Result<Vec<serde_json::Value>, String> {
    let settings = load_general_settings();
    chat::mcp_list_tools(&settings).await
}

#[tauri::command]
async fn chat_mcp_call_tool(name: String, arguments: serde_json::Value) -> Result<serde_json::Value, String> {
    let settings = load_general_settings();
    chat::mcp_call_tool(&settings, name, arguments).await
}

#[tauri::command]
async fn chat_send(input: chat::ChatSendInput) -> Result<chat::ChatSendOutput, String> {
    let settings = load_general_settings();
    chat::chat_send(input, &settings).await
}

#[tauri::command]
async fn chat_send_stream_start(
    app: tauri::AppHandle,
    input: chat::ChatSendInput,
) -> Result<chat::ChatStreamStartOutput, String> {
    let settings = load_general_settings();
    chat::chat_send_stream_start(app, input, &settings).await
}

#[tauri::command]
fn chat_stop_stream(app: tauri::AppHandle, stream_id: String) -> Result<bool, String> {
    let stopped = chat::stop_stream(stream_id.clone())?;
    if stopped {
        let _ = app.emit(
            "chat_stream_stopped",
            chat::ChatStreamStoppedEvent {
                stream_id: stream_id.clone(),
            },
        );
    }
    Ok(stopped)
}

#[tauri::command]
async fn chat_regenerate(
    app: tauri::AppHandle,
    input: chat::ChatRegenerateInput,
) -> Result<chat::ChatStreamStartOutput, String> {
    let settings = load_general_settings();
    chat::regenerate(app, input, &settings).await
}

#[tauri::command]
fn chat_fork_from_message(input: chat::ChatForkInput) -> Result<chat::Topic, String> {
    chat::fork_from_message(input)
}

#[tauri::command]
fn chat_list_branches(root_topic_id: String) -> Result<Vec<chat::Topic>, String> {
    chat::list_branches(root_topic_id)
}

#[tauri::command]
fn chat_adopt_branch_result(input: chat::ChatAdoptInput) -> Result<chat::Message, String> {
    chat::adopt_branch_result(input)
}

#[tauri::command]
fn chat_save_snapshot(snapshot: chat::ChatSnapshot) -> Result<(), String> {
    chat::save_chat_snapshot(snapshot)
}

#[tauri::command]
fn chat_load_snapshot() -> Result<Option<chat::ChatSnapshot>, String> {
    chat::load_chat_snapshot()
}

#[tauri::command]
fn chat_clear_snapshot() -> Result<(), String> {
    chat::clear_chat_snapshot()
}

#[tauri::command]
fn chat_export_topic(topic_id: String, format: Option<String>) -> Result<String, String> {
    chat::export_topic(topic_id, format.unwrap_or_else(|| "markdown".to_string()))
}

#[tauri::command]
fn chat_metrics() -> Result<serde_json::Value, String> {
    chat::chat_metrics()
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(McpState::default())
        .manage(PdfPickAllowlist::default())
        .invoke_handler(tauri::generate_handler![
            get_config_dir,
            load_ec2_config,
            load_nav_config,
            load_webstack_mirror_cache,
            sync_webstack_mirror,
            cache_webstack_logo,
            load_network_config,
            list_network_interfaces,
            apply_network_profile,
            is_process_elevated,
            load_proxy_config,
            apply_proxy_profile,
            disable_proxy,
            get_current_proxy_state,
            list_ec2_instances,
            get_ec2_instance_detail,
            start_ec2_instance,
            stop_ec2_instance,
            reboot_ec2_instance,
            open_url,
            read_file_as_base64,
            sync_pdf_read_allowlist,
            pick_pdf_file,
            init_config_dir,
            list_config_files,
            list_config_samples,
            read_config_file,
            write_config_file,
            get_general_settings,
            update_general_settings,
            restart_mcp_server,
            save_mcp_settings_and_restart,
            get_mcp_tool_categories,
            get_integration_targets,
            integration_apply,
            integration_remove,
            get_skill_integration_targets,
            skill_integration_apply,
            skill_integration_remove,
            get_mcp_enabled,
            toggle_mcp_server,
            generate_mcp_auth_token,
            quit_app,
            show_main_window,
            get_llm_settings,
            get_llm_provider_presets,
            save_llm_settings,
            get_translate_settings,
            save_translate_settings,
            quote_get_settings,
            quote_save_settings,
            quote_list,
            quote_create,
            quote_get,
            quote_update_meta,
            quote_save_sheet,
            quote_delete,
            quote_export_excel,
            quote_import_from_excel,
            llm_chat,
            llm_test_provider,
            chat_get_settings,
            chat_save_settings,
            chat_list_assistants,
            chat_create_assistant,
            chat_update_assistant,
            chat_delete_assistant,
            chat_list_topics,
            chat_create_topic,
            chat_rename_topic,
            chat_delete_topic,
            chat_set_topic_archived,
            chat_set_topic_model_override,
            chat_clear_topic_messages,
            chat_get_topic_messages,
            chat_estimate_tokens,
            chat_web_search,
            chat_kb_add_document,
            chat_kb_search,
            chat_mcp_list_tools,
            chat_mcp_call_tool,
            chat_send,
            chat_send_stream_start,
            chat_stop_stream,
            chat_regenerate,
            chat_fork_from_message,
            chat_list_branches,
            chat_adopt_branch_result,
            chat_save_snapshot,
            chat_load_snapshot,
            chat_clear_snapshot,
            chat_export_topic,
            chat_metrics,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let settings = load_general_settings();
                if settings.close_behavior == "to_tray" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let settings = load_general_settings();
            if settings.start_minimized {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.hide();
                }
            }
            let state = app.state::<McpState>();
            if settings.mcp_enabled {
                let (tx, rx) = tokio::sync::oneshot::channel();
                {
                    let mut guard = match state.shutdown_tx.lock() {
                        Ok(g) => g,
                        Err(poisoned) => poisoned.into_inner(),
                    };
                    *guard = Some(tx);
                }
                let s = settings.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = mcp::run_server(s.clone(), rx).await {
                        eprintln!("MCP server error: {}", e);
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            eprintln!("error while running tauri application: {}", e);
        });
}
