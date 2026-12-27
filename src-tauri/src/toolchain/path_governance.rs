//! PATH 治理：重复项与失效目录检测。

use std::collections::HashMap;

use super::dto::{
    PathCleanResultDto, PathEntryAuditDto, PathGovernanceDto, PathLayerGovernanceDto,
};
use super::install::{assert_install_confirmed, generate_install_confirm_token};
use super::path_util::{normalize_path_key, path_entries, path_entry_exists};
use crate::env::{read_process_env, read_user_env, set_user_env};

fn audit_layer(raw: &str, source: &str) -> PathLayerGovernanceDto {
    let entries_raw = path_entries(raw);
    let mut first_index_by_key: HashMap<String, usize> = HashMap::new();
    let mut audits = Vec::with_capacity(entries_raw.len());
    let mut duplicate_count = 0usize;
    let mut missing_count = 0usize;

    for (index, raw_entry) in entries_raw.iter().enumerate() {
        let key = normalize_path_key(raw_entry);
        let (expanded, exists) = path_entry_exists(raw_entry);

        let duplicate_of_index = if let Some(&first) = first_index_by_key.get(&key) {
            duplicate_count += 1;
            Some(first)
        } else {
            first_index_by_key.insert(key, index);
            None
        };

        let is_duplicate = duplicate_of_index.is_some();
        if !exists {
            missing_count += 1;
        }

        audits.push(PathEntryAuditDto {
            index,
            raw: raw_entry.clone(),
            expanded: Some(expanded),
            exists,
            is_duplicate,
            duplicate_of_index,
        });
    }

    PathLayerGovernanceDto {
        source: source.to_string(),
        entries: audits,
        total: entries_raw.len(),
        duplicate_count,
        missing_count,
    }
}

pub fn analyze_path_governance() -> PathGovernanceDto {
    let process_raw = read_process_env("PATH").unwrap_or_default();
    let process = audit_layer(&process_raw, "process");

    let user = read_user_env("PATH").map(|u| audit_layer(&u, "user"));

    PathGovernanceDto { process, user }
}

/// `mode`: `duplicates` | `missing` | `all`
pub fn clean_user_path(
    mode: &str,
    confirm_token: Option<&str>,
    force_yes: bool,
) -> Result<PathCleanResultDto, String> {
    if !matches!(mode, "duplicates" | "missing" | "all") {
        return Err(format!("不支持的清理模式: {mode}"));
    }

    assert_install_confirmed(&format!("path-clean-{mode}"), confirm_token, force_yes)?;

    let user_path = read_user_env("PATH").ok_or_else(|| "未读取到用户 PATH".to_string())?;
    let entries = path_entries(&user_path);
    let mut seen: HashMap<String, ()> = HashMap::new();
    let mut kept = Vec::new();
    let mut removed_duplicates = 0usize;
    let mut removed_missing = 0usize;

    for raw in entries {
        let key = normalize_path_key(&raw);
        let (_, exists) = path_entry_exists(&raw);
        let mut remove = false;

        if (mode == "missing" || mode == "all") && !exists {
            removed_missing += 1;
            remove = true;
        }

        if !remove && (mode == "duplicates" || mode == "all") && seen.contains_key(&key) {
            removed_duplicates += 1;
            remove = true;
        }

        if !remove {
            seen.insert(key, ());
            kept.push(raw);
        }
    }

    if removed_duplicates == 0 && removed_missing == 0 {
        return Ok(PathCleanResultDto {
            success: true,
            message: "用户 PATH 无需清理".to_string(),
            removed_duplicates: 0,
            removed_missing: 0,
            remaining_count: kept.len(),
        });
    }

    let new_path = kept.join(";");
    set_user_env("PATH", Some(&new_path))?;

    Ok(PathCleanResultDto {
        success: true,
        message: format!(
            "已从用户 PATH 移除 {removed_duplicates} 个重复项、{removed_missing} 个失效目录。请新开终端后重新检测。"
        ),
        removed_duplicates,
        removed_missing,
        remaining_count: kept.len(),
    })
}

#[allow(dead_code)] // CLI/confirm helper API (parallel to preferred_python_confirm_token)
pub fn path_clean_confirm_token(mode: &str) -> String {
    generate_install_confirm_token(&format!("path-clean-{mode}"))
}

#[cfg(windows)]
pub fn reveal_path_in_explorer(raw: &str) -> Result<(), String> {
    let (expanded, exists) = path_entry_exists(raw);
    if !exists {
        return Err(format!("目录不存在，无法在资源管理器中打开：{expanded}"));
    }
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            Foundation::RPC_E_CHANGED_MODE,
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
            UI::{
                Shell::{
                    ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW,
                },
                WindowsAndMessaging::SW_SHOWNORMAL,
            },
        },
    };
    let folder: Vec<u16> = expanded.encode_utf16().chain(Some(0)).collect();
    // SAFETY: `CoInitializeEx` initializes COM for the current thread with no pointer parameters.
    unsafe {
        let initialized = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        if initialized.is_err() && initialized != RPC_E_CHANGED_MODE {
            return Err(format!("无法初始化 Windows Shell: {initialized:?}"));
        }
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
            lpVerb: w!("open"),
            lpFile: PCWSTR(folder.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        let opened = ShellExecuteExW(&mut info);
        if initialized.is_ok() {
            CoUninitialize();
        }
        opened.map_err(|e| format!("无法打开资源管理器: {e}"))?;
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn reveal_path_in_explorer(_raw: &str) -> Result<(), String> {
    Err("仅在 Windows 上支持打开资源管理器".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_duplicate_and_missing() {
        let raw =
            "C:\\Windows\\System32;C:\\Windows\\System32;C:\\__lml_missing_path__".to_string();
        let layer = audit_layer(&raw, "process");
        assert_eq!(layer.total, 3);
        assert_eq!(layer.duplicate_count, 1);
        assert_eq!(layer.missing_count, 1);
        assert!(layer.entries[1].is_duplicate);
        assert!(!layer.entries[2].exists);
    }

    #[test]
    fn audit_counts_dup_and_missing_in_mixed_layer() {
        let raw =
            "C:\\Windows\\System32;C:\\Windows\\System32;C:\\__lml_missing_path__;C:\\Windows"
                .to_string();
        // inject into env for test - we test the filter logic via audit + manual filter
        let layer = audit_layer(&raw, "user");
        assert_eq!(layer.duplicate_count, 1);
        assert_eq!(layer.missing_count, 1);
    }
}
