use aws_credential_types::Credentials;
use aws_smithy_http_client::{tls, Builder as HttpBuilder};
use aws_sdk_ec2::config::{Builder as Ec2ConfigBuilder, Region};
use aws_sdk_ec2::error::ProvideErrorMetadata;
use aws_sdk_ec2::Client as Ec2Client;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::OnceLock;
use tauri::Emitter;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// 使用 rustls-ring 的 HTTPS 客户端（避免 Windows 上编译 aws-lc-sys）
fn ec2_http_client() -> &'static aws_smithy_runtime_api::client::http::SharedHttpClient {
    static CLIENT: OnceLock<aws_smithy_runtime_api::client::http::SharedHttpClient> = OnceLock::new();
    CLIENT.get_or_init(|| {
        HttpBuilder::new()
            .tls_provider(tls::Provider::Rustls(tls::rustls_provider::CryptoMode::Ring))
            .build_https()
    })
}

/// 将 EC2 操作错误转为用户可读字符串（优先使用 AWS 返回的 code + message）
fn ec2_op_error_msg(e: impl ProvideErrorMetadata + std::fmt::Display) -> String {
    let meta = e.meta();
    let code = meta.code().unwrap_or("Error");
    let msg = meta.message().unwrap_or("未知错误");
    format!("{}: {}", code, msg)
}

mod config;
mod hf_hub;
mod models;
mod ollama;

#[derive(Debug, Serialize, Deserialize)]
pub struct AwsCredsDto {
    pub alias: String,
    pub region: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub session_token: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct MachineDto {
    pub key: String,
    pub id: String,
    pub alias: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TenantDto {
    pub tenant_id: String,
    pub aws: AwsCredsDto,
    pub machines: Vec<MachineDto>,
}

#[derive(Debug, Serialize)]
pub struct InstanceRow {
    pub id: String,
    pub alias: String,
    #[serde(rename = "type")]
    pub instance_type: String,
    pub state: String,
    pub ip: String,
}

fn config_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".lml-tool")
}

fn ec2_config_path() -> PathBuf {
    config_dir().join("ec2.toml")
}

fn nav_config_path() -> PathBuf {
    config_dir().join("nav.toml")
}

fn network_config_path() -> PathBuf {
    config_dir().join("network.toml")
}

fn proxy_config_path() -> PathBuf {
    config_dir().join("proxy.toml")
}

fn models_config_path() -> PathBuf {
    config_dir().join("models.toml")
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
    match result {
        Ok(Ok(msg)) => Ok(msg),
        Ok(Err(e)) => Err(e),
        Err(je) => Err(je.to_string()),
    }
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
                    let s = String::from_utf8_lossy(&o.stdout).trim();
                    Ok(s == "0")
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
    proxy::apply_proxy_profile(&proxy_config_path(), &profile_id)
}

#[tauri::command]
fn disable_proxy() -> Result<String, String> {
    proxy::disable_proxy()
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
mod proxy;

#[tauri::command]
async fn list_ec2_instances(tenant_id: String) -> Result<Vec<InstanceRow>, String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let region = Region::new(tenant.aws.region.clone());
    let cfg = Ec2ConfigBuilder::default()
        .region(region)
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    let mut rows = Vec::new();
    for m in &tenant.machines {
        let state = describe_instance_state(&client, &m.id).await.unwrap_or_else(|| "unknown".to_string());
        let (itype, ip) = describe_instance_info(&client, &m.id).await.unwrap_or(("-".to_string(), "-".to_string()));
        rows.push(InstanceRow {
            id: m.id.clone(),
            alias: m.alias.clone(),
            instance_type: itype,
            state,
            ip,
        });
    }
    Ok(rows)
}

async fn describe_instance_state(client: &Ec2Client, instance_id: &str) -> Option<String> {
    let out = client
        .describe_instances()
        .instance_ids(instance_id)
        .send()
        .await
        .ok()?;
    for r in out.reservations() {
        for i in r.instances() {
            let name = i
                .state()
                .and_then(|s| s.name())
                .map(|n| format!("{n:?}").to_lowercase());
            return Some(name.unwrap_or_else(|| "unknown".to_string()));
        }
    }
    None
}

/// 规范化实例类型显示：小写、下划线改点，无点时在尺寸后缀前插入点（如 c32xlarge -> c3.2xlarge）
fn normalize_instance_type(s: &str) -> String {
    let s = s.to_lowercase().replace('_', ".");
    if s.contains('.') {
        return s;
    }
    const SUFFIXES: &[&str] = &[
        "8xlarge", "4xlarge", "2xlarge", "xlarge", "large", "medium", "small", "micro", "nano",
        "metal",
    ];
    for suffix in SUFFIXES {
        if let Some(rest) = s.strip_suffix(suffix) {
            if rest.is_empty() {
                return s;
            }
            return format!("{}.{}", rest, suffix);
        }
    }
    s
}

async fn describe_instance_info(client: &Ec2Client, instance_id: &str) -> Option<(String, String)> {
    let out = client
        .describe_instances()
        .instance_ids(instance_id)
        .send()
        .await
        .ok()?;
    for r in out.reservations() {
        for i in r.instances() {
            let itype = i
                .instance_type()
                .map(|t| normalize_instance_type(&format!("{t:?}")))
                .unwrap_or_else(|| "-".to_string());
            let ip = i
                .public_ip_address()
                .map(|s| s.to_string())
                .or_else(|| i.private_ip_address().map(|s| s.to_string()))
                .unwrap_or_else(|| "-".to_string());
            return Some((itype, ip));
        }
    }
    None
}

#[tauri::command]
async fn start_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let cfg = Ec2ConfigBuilder::default()
        .region(Region::new(tenant.aws.region.clone()))
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    client
        .start_instances()
        .instance_ids(&instance_id)
        .send()
        .await
        .map_err(ec2_op_error_msg)?;
    Ok(())
}

#[tauri::command]
async fn stop_ec2_instance(tenant_id: String, instance_id: String, force: bool) -> Result<(), String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let cfg = Ec2ConfigBuilder::default()
        .region(Region::new(tenant.aws.region.clone()))
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    client
        .stop_instances()
        .instance_ids(&instance_id)
        .force(force)
        .send()
        .await
        .map_err(ec2_op_error_msg)?;
    Ok(())
}

#[tauri::command]
async fn reboot_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let cfg = Ec2ConfigBuilder::default()
        .region(Region::new(tenant.aws.region.clone()))
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    client
        .reboot_instances()
        .instance_ids(&instance_id)
        .send()
        .await
        .map_err(ec2_op_error_msg)?;
    Ok(())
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
    Ok(if created.is_empty() {
        "配置目录已存在，未创建新文件".to_string()
    } else {
        format!("已创建: {}", created.join(", "))
    })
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
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(&path, content).map_err(|e| e.to_string())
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
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// 读取本地文件为 base64，供前端 PDF 查看器等使用（路径通常来自系统文件选择对话框）
#[tauri::command]
fn read_file_as_base64(path: String) -> Result<String, String> {
    let path = PathBuf::from(&path);
    if !path.is_file() {
        return Err("路径不是文件".to_string());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// 打开系统文件选择对话框（PDF），返回用户选择的路径；用于前端 dialog 失效时兜底
#[tauri::command]
async fn pick_pdf_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    app.dialog()
        .file()
        .add_filter("PDF", &["pdf"])
        .pick_file(move |file| {
            let path = file.map(|p| p.to_string());
            let _ = tx.send(path);
        });
    rx.await.map_err(|_| "对话框返回失败".to_string())
}

// ---------- 模型下载 ----------
#[derive(Debug, Serialize, Deserialize)]
pub struct ModelDownloadConfigDto {
    pub default_save_path: String,
    pub huggingface_token: String,
    pub use_hf_mirror: bool,
}

#[tauri::command]
fn load_model_download_config() -> Result<ModelDownloadConfigDto, String> {
    let cfg = models::load(&models_config_path())?;
    Ok(ModelDownloadConfigDto {
        default_save_path: cfg.default_save_path,
        huggingface_token: cfg.huggingface_token,
        use_hf_mirror: cfg.use_hf_mirror,
    })
}

#[tauri::command]
fn save_model_download_config(cfg: ModelDownloadConfigDto) -> Result<(), String> {
    let m = models::ModelDownloadConfig {
        default_save_path: cfg.default_save_path,
        huggingface_token: cfg.huggingface_token,
        use_hf_mirror: cfg.use_hf_mirror,
    };
    models::save(&models_config_path(), &m)
}

/// HF 下载取消状态（暂停请求）
pub struct HfDownloadState {
    pub cancel_requested: std::sync::atomic::AtomicBool,
}

impl Default for HfDownloadState {
    fn default() -> Self {
        Self {
            cancel_requested: std::sync::atomic::AtomicBool::new(false),
        }
    }
}

/// 请求暂停当前 HF 下载（当前文件完成后停止，再次点击「继续」可断点续传）
#[tauri::command]
fn request_hf_download_cancel(state: tauri::State<'_, HfDownloadState>) {
    state.cancel_requested.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// 从 Hugging Face 下载模型/数据集（纯 Rust，支持断点续传、进度、暂停/继续、镜像）
#[tauri::command]
async fn download_hf_repo(
    app: tauri::AppHandle,
    state: tauri::State<'_, HfDownloadState>,
    repo_id: String,
    local_dir: String,
    token: Option<String>,
    use_hf_mirror: bool,
) -> Result<String, String> {
    state.cancel_requested.store(false, std::sync::atomic::Ordering::Relaxed);

    let repo_id = repo_id.trim();
    if repo_id.is_empty() {
        return Err("repo_id 不能为空".to_string());
    }
    let repo_id = normalize_hf_repo_id(repo_id);
    let (repo_id, repo_type) = hf_hub::parse_repo_id_and_type(&repo_id);
    let local_dir = std::path::PathBuf::from(local_dir.trim());
    if local_dir.as_os_str().is_empty() {
        return Err("保存路径不能为空".to_string());
    }

    let token = token
        .filter(|s| !s.is_empty())
        .or_else(|| std::env::var("HF_TOKEN").ok());
    let token_ref = token.as_deref();

    let on_progress = |e: hf_hub::ProgressEvent| {
        let _ = app.emit("hf-download-progress", &e);
    };
    let should_cancel = || state.cancel_requested.load(std::sync::atomic::Ordering::Relaxed);

    hf_hub::snapshot_download(
        &repo_id,
        "main",
        &repo_type,
        &local_dir,
        token_ref,
        use_hf_mirror,
        on_progress,
        should_cancel,
    )
    .await
}

fn normalize_hf_repo_id(input: &str) -> String {
    let s = input.trim();
    if s.starts_with("https://huggingface.co/") {
        let rest = s.trim_start_matches("https://huggingface.co/").trim_end_matches('/');
        return rest.to_string();
    }
    if s.starts_with("http://huggingface.co/") {
        let rest = s.trim_start_matches("http://huggingface.co/").trim_end_matches('/');
        return rest.to_string();
    }
    s.to_string()
}

/// 从 Ollama 注册表拉取模型到指定目录（不依赖本地 Ollama）
#[tauri::command]
async fn download_ollama_model(model_ref: String, local_dir: String) -> Result<String, String> {
    let model_ref = model_ref.trim();
    if model_ref.is_empty() {
        return Err("模型名不能为空".to_string());
    }
    let local_dir = std::path::PathBuf::from(local_dir.trim());
    if local_dir.as_os_str().is_empty() {
        return Err("保存路径不能为空".to_string());
    }
    let (repo, tag) = ollama::parse_model_ref_public(model_ref);
    let dest = local_dir.join(format!("{}@{}", repo.replace('/', "_"), tag));
    ollama::pull(model_ref, &dest).await
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(HfDownloadState::default())
        .invoke_handler(tauri::generate_handler![
            get_config_dir,
            load_ec2_config,
            load_nav_config,
            load_network_config,
            list_network_interfaces,
            apply_network_profile,
            is_process_elevated,
            load_proxy_config,
            apply_proxy_profile,
            disable_proxy,
            get_current_proxy_state,
            list_ec2_instances,
            start_ec2_instance,
            stop_ec2_instance,
            reboot_ec2_instance,
            open_url,
            read_file_as_base64,
            pick_pdf_file,
            init_config_dir,
            list_config_files,
            list_config_samples,
            read_config_file,
            write_config_file,
            load_model_download_config,
            save_model_download_config,
            request_hf_download_cancel,
            download_hf_repo,
            download_ollama_model,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
