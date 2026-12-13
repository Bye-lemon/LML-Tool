//! 将首选 Python 目录前置到 HKCU PATH。

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::config::write_preferred_python;
use super::dto::PythonPathApplyResultDto;
use super::install::{assert_install_confirmed, generate_install_confirm_token};
use super::path_util::{path_entries, paths_same};
use super::python::{detect_python_installs, is_windows_store_alias, paths_match_python};
use crate::env::{read_process_env, read_user_env, set_user_env};

fn normalize_path_key(path: &str) -> String {
    super::path_util::normalize_path_key(path)
}

pub fn preferred_python_confirm_key(python_exe: &str) -> String {
    let hash = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(normalize_path_key(python_exe).as_bytes()))
    );
    format!("python-use-{}", &hash[..16.min(hash.len())])
}

pub fn preferred_python_confirm_token(python_exe: &str) -> String {
    generate_install_confirm_token(&preferred_python_confirm_key(python_exe))
}

pub fn python_dirs_for_exe(python_exe: &str) -> Result<(String, String), String> {
    let exe = Path::new(python_exe);
    if !exe.is_file() {
        return Err(format!("Python 可执行文件不存在: {python_exe}"));
    }
    let install_dir = exe
        .parent()
        .ok_or_else(|| format!("无法解析 Python 安装目录: {python_exe}"))?
        .display()
        .to_string();
    let scripts_dir = PathBuf::from(&install_dir)
        .join("Scripts")
        .display()
        .to_string();
    Ok((install_dir, scripts_dir))
}

/// 移除已有项后，将 `prepend` 目录按顺序置于 HKCU PATH 最前。
pub fn prepend_dirs_to_user_path(prepend: &[String]) -> Result<Vec<String>, String> {
    let user_path = read_user_env("PATH").unwrap_or_default();
    let mut entries: Vec<String> = path_entries(&user_path)
        .into_iter()
        .filter(|entry| !prepend.iter().any(|p| paths_same(entry, p)))
        .collect();

    let mut ordered_prepend = Vec::new();
    for dir in prepend {
        if dir.is_empty() {
            continue;
        }
        if !Path::new(dir).is_dir() {
            return Err(format!("目录不存在或不是文件夹: {dir}"));
        }
        ordered_prepend.push(dir.clone());
    }

    entries.splice(0..0, ordered_prepend.clone());

    let new_path = entries.join(";");
    set_user_env("PATH", Some(&new_path))?;

    if let Some(proc_path) = read_process_env("PATH") {
        let mut proc_entries: Vec<String> = path_entries(&proc_path)
            .into_iter()
            .filter(|entry| !prepend.iter().any(|p| paths_same(entry, p)))
            .collect();
        proc_entries.splice(0..0, ordered_prepend.clone());
        std::env::set_var("PATH", proc_entries.join(";"));
    } else {
        std::env::set_var("PATH", &new_path);
    }

    Ok(ordered_prepend)
}

pub fn is_preferred_path_applied(python_exe: &str) -> bool {
    let Ok((install_dir, scripts_dir)) = python_dirs_for_exe(python_exe) else {
        return false;
    };
    let user_path = read_user_env("PATH").unwrap_or_default();
    let entries = path_entries(&user_path);
    if entries.len() < 2 {
        return false;
    }
    paths_same(&entries[0], &scripts_dir) && paths_same(&entries[1], &install_dir)
}

pub fn apply_preferred_python_path(
    python_exe: &str,
    confirm_token: Option<&str>,
    force_yes: bool,
) -> Result<PythonPathApplyResultDto, String> {
    let token_key = preferred_python_confirm_key(python_exe);
    assert_install_confirmed(&token_key, confirm_token, force_yes)?;

    if is_windows_store_alias(python_exe) {
        return Err("不能将 Windows Store Python 别名设为首选".to_string());
    }

    let mut warnings = Vec::new();
    let installs = detect_python_installs(&mut warnings);
    let known = installs
        .iter()
        .any(|i| paths_match_python(&i.path, python_exe));
    if !known {
        return Err(format!("未在检测结果中找到该 Python 安装: {python_exe}"));
    }

    let (install_dir, scripts_dir) = python_dirs_for_exe(python_exe)?;
    let prepended = prepend_dirs_to_user_path(&[scripts_dir.clone(), install_dir.clone()])?;
    write_preferred_python(python_exe)?;

    Ok(PythonPathApplyResultDto {
        success: true,
        message: format!(
            "首选 Python 与 PATH 已更新。\n\n{python_exe}\n\n请新开终端验证，或点击「重新检测」。"
        ),
        preferred_path: python_exe.to_string(),
        prepended_dirs: prepended,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepend_dedupes_existing() {
        let existing = r"C:\Other\bin;C:\Python312\Scripts;C:\Python312;C:\More";
        let prepend = vec![
            r"C:\Python312\Scripts".to_string(),
            r"C:\Python312".to_string(),
        ];
        let filtered: Vec<String> = path_entries(existing)
            .into_iter()
            .filter(|entry| !prepend.iter().any(|p| paths_same(entry, p)))
            .collect();
        let mut result = prepend.clone();
        result.extend(filtered);
        assert_eq!(result[0], r"C:\Python312\Scripts");
        assert_eq!(result[1], r"C:\Python312");
        assert_eq!(result[2], r"C:\Other\bin");
        assert!(!result.iter().any(|e| e == r"C:\Python312\Scripts"
            && result
                .iter()
                .filter(|x| *x == "C:\\Python312\\Scripts")
                .count()
                > 1));
    }

    #[test]
    fn confirm_key_stable_for_path() {
        let a = preferred_python_confirm_key(r"C:\Python312\python.exe");
        let b = preferred_python_confirm_key(r"c:/Python312/python.exe");
        assert_eq!(a, b);
    }
}
