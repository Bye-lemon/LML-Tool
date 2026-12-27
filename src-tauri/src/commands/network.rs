use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::dto::NetworkProfileDto;
use crate::network;
use crate::paths::network_config_path;

#[tauri::command]
pub fn load_network_config() -> Result<crate::dto::NetworkConfigDto, crate::error::AppError> {
    load_network_config_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn load_network_config_cmd_inner() -> Result<crate::dto::NetworkConfigDto, String> {
    network::load_network_config(&network_config_path()).map_err(|e| e.to_string())
}

/// 供 main 调用的“仅应用网络并退出”入口；写结果到 result_path 后 exit(0)
pub fn run_apply_network_and_exit(
    profile_id: String,
    result_path: std::path::PathBuf,
    interface_override: Option<String>,
    expected_preview: Option<String>,
) {
    use std::io::Write;
    // The elevated helper only creates this operation's result file in TEMP.
    // Never follow or overwrite a caller-provided existing file with elevated rights.
    let valid_name = result_path
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("lml-tool-apply-"))
        .and_then(|name| name.strip_suffix(".txt"))
        .is_some_and(|id| {
            !id.is_empty() && id.len() <= 32 && id.bytes().all(|ch| ch.is_ascii_hexdigit())
        });
    if result_path.parent() != Some(std::env::temp_dir().as_path()) || !valid_name {
        std::process::exit(1);
    }
    let mut result_file = match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&result_path)
    {
        Ok(file) => file,
        Err(_) => std::process::exit(1),
    };
    let iface = interface_override.as_deref();
    let res = match expected_preview.as_deref().filter(|s| !s.is_empty()) {
        Some(token) => {
            network::apply_profile_checked(&network_config_path(), &profile_id, iface, Some(token))
        }
        None => Err("未修改网络：缺少变更预览，请重新预览并确认。".into()),
    };
    let line = match &res {
        Ok(msg) => format!("OK:{}", msg),
        Err(e) => format!("ERR:{}", e),
    };
    let _ = result_file.write_all(line.as_bytes());
    std::process::exit(0);
}

#[tauri::command]
pub async fn list_network_interfaces() -> Result<Vec<String>, crate::error::AppError> {
    list_network_interfaces_cmd_inner()
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn list_network_interfaces_cmd_inner() -> Result<Vec<String>, String> {
    crate::blocking::run(network::list_network_interfaces).await?
}

#[tauri::command]
pub async fn get_network_interface_details(
) -> Result<Vec<network::NetworkInterfaceDetails>, crate::error::AppError> {
    get_network_interface_details_cmd_inner()
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn get_network_interface_details_cmd_inner(
) -> Result<Vec<network::NetworkInterfaceDetails>, String> {
    crate::blocking::run(network::network_interface_details).await?
}

#[tauri::command]
pub async fn preview_network_profile(
    profile_id: String,
    interface_override: String,
) -> Result<network::NetworkPreview, crate::error::AppError> {
    preview_network_profile_cmd_inner(profile_id, interface_override)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn preview_network_profile_cmd_inner(
    profile_id: String,
    interface_override: String,
) -> Result<network::NetworkPreview, String> {
    crate::blocking::run(move || {
        network::preview_profile(&network_config_path(), &profile_id, &interface_override)
    })
    .await?
}

#[tauri::command]
pub async fn apply_network_profile(
    profile_id: String,
    interface_override: Option<String>,
    expected_preview: String,
) -> Result<String, crate::error::AppError> {
    apply_network_profile_cmd_inner(profile_id, interface_override, expected_preview)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn apply_network_profile_cmd_inner(
    profile_id: String,
    interface_override: Option<String>,
    expected_preview: String,
) -> Result<String, String> {
    if expected_preview.is_empty() {
        return Err("未修改网络：请先预览并确认变更。".into());
    }
    let profile_id_clone = profile_id.clone();
    let interface_override_clone = interface_override.clone();
    let result = crate::blocking::run(move || {
        let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
            .try_lock()
            .map_err(|_| "已有系统变更正在运行")?;
        static APPLY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = APPLY_LOCK
            .try_lock()
            .map_err(|_| "已有网卡变更正在执行，请等待完成。".to_string())?;
        #[cfg(target_os = "windows")]
        return apply_network_profile_windows(
            &profile_id_clone,
            interface_override_clone.as_deref(),
            &expected_preview,
        );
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
        Ok(msg) => audit_command_ok(
            "apply_network_profile",
            json!({
                "profile_id": profile_id,
                "interface_override": interface_override,
                "message": msg,
            }),
        ),
        Err(err) => audit_command_err(
            "apply_network_profile",
            json!({
                "profile_id": profile_id,
                "interface_override": interface_override,
            }),
            err,
        ),
    }
    outcome
}

#[cfg(target_os = "windows")]
pub fn apply_network_profile_windows(
    profile_id: &str,
    interface_override: Option<&str>,
    expected_preview: &str,
) -> Result<String, String> {
    use std::io::Read;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let operation_id: u128 = rand::random();
    let result_path = std::env::temp_dir().join(format!("lml-tool-apply-{operation_id:x}.txt"));
    let mut args = vec![
        format!("--apply-network-profile={profile_id}"),
        format!("--result-file={}", result_path.display()),
        format!("--expected-preview={expected_preview}"),
    ];
    if let Some(iface) = interface_override {
        args.push(format!("--interface={iface}"));
    }
    let arguments = args
        .iter()
        .map(|s| quote_windows_argument(s))
        .collect::<Vec<_>>()
        .join(" ");
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            Foundation::{CloseHandle, WAIT_OBJECT_0},
            System::Threading::{WaitForSingleObject, INFINITE},
            UI::{
                Shell::{
                    ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
                },
                WindowsAndMessaging::SW_HIDE,
            },
        },
    };
    let executable: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
    let parameters: Vec<u16> = arguments.encode_utf16().chain(Some(0)).collect();
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(executable.as_ptr()),
        lpParameters: PCWSTR(parameters.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    // The executable and argument buffers remain live until ShellExecuteExW returns.
    // SAFETY: COM apartment initialization/uninitialization is balanced within this function on the current thread.
    unsafe {
        use windows::Win32::{
            Foundation::RPC_E_CHANGED_MODE,
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
        };
        let apartment = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        if apartment.is_err() && apartment != RPC_E_CHANGED_MODE {
            return Err(format!("初始化系统提权接口失败：{apartment:?}"));
        }
        let launched = ShellExecuteExW(&mut info);
        if apartment.is_ok() {
            CoUninitialize();
        }
        launched.map_err(|error| format!("请求管理员权限失败或已取消：{error}"))?;
        if info.hProcess.is_invalid() {
            return Err("无法取得管理员进程句柄，网络状态未知。".into());
        }
        let waited = WaitForSingleObject(info.hProcess, INFINITE);
        let _ = CloseHandle(info.hProcess);
        if waited != WAIT_OBJECT_0 {
            return Err("等待管理员操作失败，网络状态未知，请检查网卡实际状态。".into());
        }
    }
    match std::fs::File::open(&result_path) {
        Ok(mut f) => {
            let mut content = String::new();
            f.read_to_string(&mut content).map_err(|e| format!("无法读取应用结果，网络状态未知。请先检查网卡实际状态，再决定是否重试：{e}"))?;
            let _ = std::fs::remove_file(&result_path);
            let content = content.trim();
            if let Some(msg) = content.strip_prefix("OK:") {
                return Ok(msg.to_string());
            }
            if let Some(msg) = content.strip_prefix("ERR:") {
                return Err(msg.to_string());
            }
            Err("应用结果无效，网络状态未知。请先检查网卡实际状态，再决定是否重试。".to_string())
        }
        Err(_) => Err(
            "未获得应用结果，网络状态未知（可能取消了授权，也可能执行后未能写回结果）。请先检查网卡实际状态，再决定是否重试。".to_string(),
        ),
    }
}

#[cfg(any(target_os = "windows", test))]
fn quote_windows_argument(value: &str) -> String {
    let mut result = String::from("\"");
    let mut slashes = 0;
    for ch in value.chars() {
        if ch == '\\' {
            slashes += 1;
            continue;
        }
        if ch == '"' {
            result.push_str(&"\\".repeat(slashes * 2 + 1));
        } else {
            result.push_str(&"\\".repeat(slashes));
        }
        result.push(ch);
        slashes = 0;
    }
    result.push_str(&"\\".repeat(slashes * 2));
    result.push('"');
    result
}

#[cfg(test)]
mod network_elevation_tests {
    use super::quote_windows_argument;

    #[test]
    fn quotes_spaces_unicode_and_trailing_backslashes_without_execution() {
        assert_eq!(
            quote_windows_argument("--interface=公司 Ethernet"),
            "\"--interface=公司 Ethernet\""
        );
        assert_eq!(
            quote_windows_argument("C:\\Some Folder\\"),
            "\"C:\\Some Folder\\\\\""
        );
        assert_eq!(quote_windows_argument("a\"b"), "\"a\\\"b\"");
    }
}

#[tauri::command]
pub async fn is_process_elevated() -> Result<bool, crate::error::AppError> {
    is_process_elevated_cmd_inner()
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn is_process_elevated_cmd_inner() -> Result<bool, String> {
    let result = crate::blocking::run(|| {
        #[cfg(target_os = "windows")]
        {
            use windows::Win32::{
                Foundation::{CloseHandle, HANDLE},
                Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY},
                System::Threading::{GetCurrentProcess, OpenProcessToken},
            };
            // SAFETY: Opens the current process token, reads `TOKEN_ELEVATION` into a matching stack local, and closes the token.
            unsafe {
                let mut token = HANDLE::default();
                OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)
                    .map_err(|e| e.to_string())?;
                let mut elevation = TOKEN_ELEVATION::default();
                let mut returned = 0;
                let result = GetTokenInformation(
                    token,
                    TokenElevation,
                    Some((&mut elevation as *mut TOKEN_ELEVATION).cast()),
                    std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                    &mut returned,
                );
                let _ = CloseHandle(token);
                result.map_err(|e| e.to_string())?;
                Ok(elevation.TokenIsElevated != 0)
            }
        }
        #[cfg(target_os = "linux")]
        {
            let out = crate::process::hidden_command("sh")
                .args(["-c", "id -u"])
                .output();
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

pub fn cli_list_network_interfaces() -> Result<Vec<String>, String> {
    network::list_network_interfaces()
}

pub fn cli_list_network_profiles() -> Result<Vec<NetworkProfileDto>, String> {
    let cfg = network::load_network_config(&network_config_path()).map_err(|e| e.to_string())?;
    Ok(cfg.profiles)
}

pub fn cli_apply_network_profile(
    profile_id: String,
    interface: Option<String>,
) -> Result<String, String> {
    network::apply_profile(&network_config_path(), &profile_id, interface.as_deref())
}
