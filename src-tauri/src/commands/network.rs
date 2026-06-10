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
pub fn list_network_interfaces() -> Result<Vec<String>, String> {
    network::list_network_interfaces()
}

#[tauri::command]
pub async fn apply_network_profile(
    profile_id: String,
    interface_override: Option<String>,
) -> Result<String, String> {
    let profile_id_clone = profile_id.clone();
    let interface_override_clone = interface_override.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        return apply_network_profile_windows(
            &profile_id_clone,
            interface_override_clone.as_deref(),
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
) -> Result<String, String> {
    use std::io::Read;
    use std::process::Command;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let result_path = std::env::temp_dir().join("lml-tool-apply-result.txt");
    let _ = std::fs::remove_file(&result_path);
    let exe_esc = exe.to_string_lossy().replace('\'', "''");
    let result_esc = result_path.to_string_lossy().replace('\'', "''");
    let pid_esc = profile_id.replace('\'', "''");
    let iface_esc = interface_override
        .map(|i| i.replace('\'', "''"))
        .unwrap_or_default();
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
        Err(_) => Err(
            "未获得管理员权限或已取消 UAC，应用未执行。请重试并点「是」以允许更改。".to_string(),
        ),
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
