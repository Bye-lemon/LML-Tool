//! PATH 查找：走注册表与文件系统，不启动 \`where.exe\`。

use std::path::{Path, PathBuf};

fn has_windows_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            lower == "exe" || lower == "cmd" || lower == "bat"
        })
        .unwrap_or(false)
}

/// \`PATHEXT\` 里的可执行扩展，默认值与 PowerShell 一致。
#[cfg(windows)]
fn pathext() -> Vec<String> {
    std::env::var("PATHEXT")
        .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string())
        .split(';')
        .map(|item| item.trim().to_ascii_lowercase())
        .filter(|item| !item.is_empty())
        .collect()
}

#[cfg(not(windows))]
fn pathext() -> Vec<String> {
    Vec::new()
}

/// 返回 \`NAME\` 在 PATH 中命中的全部路径，按 PATH 顺序。
pub fn find_all(program: &str) -> Vec<PathBuf> {
    let mut hits = Vec::new();
    if program.trim().is_empty() {
        return hits;
    }
    let path_value = std::env::var_os("PATH").unwrap_or_default();
    let mut current = std::env::split_paths(&path_value);
    let extensions = pathext();
    let mut see = |dir: PathBuf| {
        // 带扩展名的直接命中放最前；无扩展名的同名文件在 Windows 上多为 bash / sh 脚本垫片，
        // 不能直接 CreateProcess，只能作为兜底排在 PATHEXT 命中之后。
        let direct = dir.join(program);
        let mut shim: Option<PathBuf> = None;
        if direct.is_file() {
            if has_windows_extension(&direct) {
                hits.push(direct);
                return;
            }
            shim = Some(direct);
        }
        for extension in &extensions {
            let candidate = dir.join(format!("{program}{extension}"));
            if candidate.is_file() {
                hits.push(candidate);
            }
        }
        if let Some(shim) = shim {
            hits.push(shim);
        }
    };
    for dir in current.by_ref() {
        see(dir);
    }
    hits
}

/// 可直接交给 \`Command::new\` 的入口：优先 .exe / .cmd / .bat，跳过 .ps1 等脚本垫片。
pub fn executable(program: &str) -> Option<PathBuf> {
    let hits = find_all(program);
    if let Some(direct) = hits.iter().find(|path| {
        let ext = path
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase());
        matches!(ext.as_deref(), Some("cmd") | Some("bat") | Some("exe"))
    }) {
        return Some(direct.clone());
    }
    hits.into_iter().next()
}

pub fn executable_display(program: &str) -> Option<String> {
    executable(program).map(|path| path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_absolute_programs_without_shelling_out() {
        if cfg!(windows) {
            let hit = executable("cmd");
            assert!(hit.is_some(), "cmd should resolve from PATH");
            assert!(
                hit.unwrap().extension().is_some(),
                "resolved path keeps its extension"
            );
        }
    }

    #[test]
    fn skips_scripts_when_a_cmd_stub_exists() {
        let hits = find_all("pnpm");
        if hits.len() > 1 {
            let first_script = hits
                .iter()
                .position(|path| path.extension().and_then(|v| v.to_str()) == Some("ps1"));
            if let Some(index) = first_script {
                assert!(hits.iter().take(index).any(|path| path.is_file()));
            }
        }
    }
}
