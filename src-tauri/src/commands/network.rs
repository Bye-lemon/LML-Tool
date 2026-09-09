use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::dto::NetworkProfileDto;
use crate::network;
use crate::paths::network_config_path;

#[tauri::command]
pub fn load_network_config() -> Result<crate::dto::NetworkConfigDto, String> {
    network::load_network_config(&network_config_path()).map_err(|e| e.to_string())
}

/// 供 main 调用的“仅应用网络并退出”入口；写结果到 result_path 后 exit(0)
pub fn run_apply_network_and_exit(
    profile_id: String,
    result_path: std::path::PathBuf,
    interface_override: Option<String>,
    expected_preview: Option<String>,
) {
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
    let _ = std::fs::write(&result_path, line);
    std::process::exit(0);
}

#[tauri::command]
pub fn list_network_interfaces() -> Result<Vec<String>, String> {
    network::list_network_interfaces()
}

#[tauri::command]
pub async fn get_network_interface_details() -> Result<Vec<network::NetworkInterfaceDetails>, String>
{
    tauri::async_runtime::spawn_blocking(network::network_interface_details)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn preview_network_profile(
    profile_id: String,
    interface_override: String,
) -> Result<network::NetworkPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        network::preview_profile(&network_config_path(), &profile_id, &interface_override)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_network_profile(
    profile_id: String,
    interface_override: Option<String>,
    expected_preview: String,
) -> Result<String, String> {
    if expected_preview.is_empty() {
        return Err("未修改网络：请先预览并确认变更。".into());
    }
    let profile_id_clone = profile_id.clone();
    let interface_override_clone = interface_override.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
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
    use std::process::Command;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let operation_id: u128 = rand::random();
    let result_path = std::env::temp_dir().join(format!("lml-tool-apply-{operation_id:x}.txt"));
    let exe_esc = exe.to_string_lossy().replace('\'', "''");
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
        .join(" ")
        .replace('\'', "''");
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
$exe = '{exe_esc}'
Start-Process -FilePath $exe -ArgumentList '{arguments}' -Verb RunAs -WindowStyle Hidden -Wait
"#,
        exe_esc = exe_esc,
        arguments = arguments,
    );
    let script_path = std::env::temp_dir().join(format!("lml-tool-apply-{operation_id:x}.ps1"));
    // A BOM lets Windows PowerShell 5.1 decode localized adapter names correctly.
    std::fs::write(&script_path, format!("\u{feff}{script}")).map_err(|e| e.to_string())?;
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
pub async fn is_process_elevated() -> Result<bool, String> {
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
