//! Harness 可执行文件与版本探测：按扩展名排序候选、按需跑 --version 取版本号。

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use super::{Builtin, VersionSource};

/// 本机把桌面端装在 D:\Programs；系统标准位置另由环境变量给出。
const EXTRA_INSTALL_ROOT: &str = r"D:\Programs";

/// --version 的等待上限；正常输出在 1s 内返回。
const VERSION_TIMEOUT: Duration = Duration::from_secs(5);

fn extension_of(path: &str) -> Option<String> {
    Path::new(path)
        .extension()
        .map(|value| value.to_string_lossy().to_ascii_lowercase())
}

/// 优先级：原生命令与批处理 0，PowerShell shim 1，无扩展名脚本 2。
fn extension_rank(path: &str) -> u8 {
    match extension_of(path).as_deref() {
        Some("exe" | "cmd" | "bat" | "com") => 0,
        Some("ps1") => 1,
        _ => 2,
    }
}

/// 按扩展名稳定排序：同优先级保持传入顺序。
fn prefer_runnable(candidates: Vec<String>) -> Vec<String> {
    let mut ranked: Vec<(u8, usize, String)> = candidates
        .into_iter()
        .enumerate()
        .map(|(order, path)| (extension_rank(&path), order, path))
        .collect();
    ranked.sort_by(|left, right| (left.0, left.1).cmp(&(right.0, right.1)));
    ranked.into_iter().map(|(_, _, path)| path).collect()
}

/// 命中顺序：PATH（按 PATHEXT 解析，含 .cmd / .ps1 shim）→ %APPDATA%\npm 的全局 shim
/// → 已知安装目录。PATH 候选先按扩展名排序，免得无扩展名的 shell 脚本抢占 .exe / .cmd。
/// 都没有返回空串。
pub(super) fn find_exe(def: &Builtin) -> String {
    if let Some(found) = prefer_runnable(crate::toolchain::where_exe(def.cmd))
        .into_iter()
        .next()
    {
        return found;
    }
    if let Some(shim) = def.shim {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let path = PathBuf::from(appdata).join("npm").join(shim);
            if path.is_file() {
                return path.to_string_lossy().into_owned();
            }
        }
    }
    install_roots()
        .into_iter()
        .map(|root| root.join(def.app_dir).join(def.exe_name))
        .find(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn install_roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
    if let Some(local) = dirs::data_local_dir() {
        roots.push(local.join("Programs"));
    }
    roots.push(PathBuf::from(EXTRA_INSTALL_ROOT));
    roots
}

/// 跑一次 --version 取版本：可执行文件为空、启动失败、超时或输出里没有版本号都返回 None。
pub(super) fn probe_version(exe: &str) -> Option<String> {
    if exe.trim().is_empty() {
        return None;
    }
    let output = crate::process::run(&mut version_command(exe), VERSION_TIMEOUT).ok()?;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    parse_version(&text)
}

/// .exe 直接执行；.cmd/.bat 经 cmd /c；.ps1 经 powershell -Command。
fn version_command(exe: &str) -> Command {
    match extension_of(exe).as_deref() {
        Some("cmd" | "bat") => {
            let mut command = crate::process::hidden_command("cmd");
            command.args(["/D", "/C", exe, "--version"]);
            command
        }
        Some("ps1") => {
            let script = format!("& '{}' --version", exe.replace('\'', "''"));
            let mut command = crate::process::hidden_command("powershell");
            command.args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ]);
            command
        }
        _ => {
            let mut command = crate::process::hidden_command(exe);
            command.arg("--version");
            command
        }
    }
}

/// 输出里第一个 \d+\.\d+(\.\d+)? 数字串。
fn parse_version(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if !bytes[index].is_ascii_digit() {
            index += 1;
            continue;
        }
        let start = index;
        index = skip_digits(bytes, index);
        if bytes.get(index) != Some(&b'.') {
            continue;
        }
        let minor = skip_digits(bytes, index + 1);
        if minor == index + 1 {
            continue;
        }
        index = minor;
        if bytes.get(index) == Some(&b'.') {
            let patch = skip_digits(bytes, index + 1);
            if patch > index + 1 {
                index = patch;
            }
        }
        return Some(text[start..index].to_string());
    }
    None
}

fn skip_digits(bytes: &[u8], mut index: usize) -> usize {
    while bytes.get(index).is_some_and(u8::is_ascii_digit) {
        index += 1;
    }
    index
}

/// 读 JSON 里的版本字段；文件缺失、内容非法或值不是非空字符串都返回 None。
pub(super) fn read_version(source: VersionSource, config_dir: &str, exe: &str) -> Option<String> {
    let (base, file, key) = match source {
        VersionSource::Config(file, key) => (PathBuf::from(config_dir), file, key),
        VersionSource::Exe(file, key) => (exe_dir(exe)?, file, key),
    };
    let text = std::fs::read_to_string(base.join(file)).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let version = value.get(key)?.as_str()?.trim();
    (!version.is_empty()).then(|| version.to_string())
}

fn exe_dir(exe: &str) -> Option<PathBuf> {
    Path::new(exe).parent().map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candidates(paths: &[&str]) -> Vec<String> {
        paths.iter().map(|path| (*path).to_string()).collect()
    }

    #[test]
    fn prefer_runnable_ranks_batch_and_exe_before_extensionless_shims() {
        let ordered = prefer_runnable(candidates(&[
            r"D:\Library\nvm4w\nodejs\codex",
            r"D:\Library\nvm4w\nodejs\codex.cmd",
            r"C:\bin\codex.exe",
            r"C:\bin\codex.ps1",
            r"C:\bin\codex.bat",
        ]));
        assert_eq!(
            ordered,
            candidates(&[
                r"D:\Library\nvm4w\nodejs\codex.cmd",
                r"C:\bin\codex.exe",
                r"C:\bin\codex.bat",
                r"C:\bin\codex.ps1",
                r"D:\Library\nvm4w\nodejs\codex",
            ])
        );
    }

    #[test]
    fn prefer_runnable_keeps_where_exe_order_within_one_rank() {
        let inputs = candidates(&[
            r"C:\a\nodejs\opencode",
            r"C:\b\nodejs\opencode.cmd",
            r"C:\a\nodejs\opencode.cmd",
            r"C:\c\nodejs\opencode",
        ]);
        let ordered = prefer_runnable(inputs.clone());
        assert_eq!(
            ordered,
            candidates(&[
                r"C:\b\nodejs\opencode.cmd",
                r"C:\a\nodejs\opencode.cmd",
                r"C:\a\nodejs\opencode",
                r"C:\c\nodejs\opencode",
            ])
        );
        assert_eq!(prefer_runnable(Vec::new()), Vec::<String>::new());
        assert_eq!(prefer_runnable(inputs.clone()).len(), inputs.len());
    }

    #[test]
    fn extension_rank_covers_uppercase_and_unknown_extensions() {
        assert_eq!(extension_rank(r"C:\bin\CODEX.EXE"), 0);
        assert_eq!(extension_rank(r"C:\bin\codex.COM"), 0);
        assert_eq!(extension_rank(r"C:\bin\codex.ps1"), 1);
        assert_eq!(extension_rank(r"C:\bin\codex.sh"), 2);
        assert_eq!(extension_rank(r"C:\bin\codex"), 2);
    }

    #[test]
    fn parse_version_reads_the_first_version_like_token() {
        assert_eq!(
            parse_version("codex-cli 0.45.0\n"),
            Some("0.45.0".to_string())
        );
        assert_eq!(
            parse_version("1.0.83 (Claude Code)"),
            Some("1.0.83".to_string())
        );
        assert_eq!(parse_version("opencode 0.4.2"), Some("0.4.2".to_string()));
        assert_eq!(parse_version("v2.1"), Some("2.1".to_string()));
        assert_eq!(
            parse_version("warning: update node\r\n3.12.4\r\n"),
            Some("3.12.4".to_string())
        );
        assert_eq!(parse_version("1.2.3.4"), Some("1.2.3".to_string()));
        assert_eq!(
            parse_version("build 2024.10.31 (1.2.3)"),
            Some("2024.10.31".to_string())
        );
    }

    #[test]
    fn parse_version_returns_none_without_a_version() {
        assert_eq!(parse_version(""), None);
        assert_eq!(parse_version("no digits here"), None);
        assert_eq!(parse_version("build 12"), None);
        assert_eq!(parse_version("v1."), None);
        assert_eq!(parse_version("1..2"), None);
        assert_eq!(parse_version("版本 一"), None);
    }

    #[test]
    fn probe_version_skips_empty_and_missing_executables() {
        assert_eq!(probe_version(""), None);
        assert_eq!(probe_version("   "), None);
        assert_eq!(probe_version(r"Z:\missing\codex.exe"), None);
        assert_eq!(probe_version(r"Z:\missing\codex.cmd"), None);
    }

    #[test]
    fn read_version_tolerates_missing_and_malformed_files() {
        let base = std::env::temp_dir().join(format!(
            "lml-harness-detect-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or_default()
        ));
        std::fs::create_dir_all(&base).unwrap();
        let config = base.to_string_lossy().into_owned();

        assert_eq!(
            read_version(VersionSource::Config("none.json", "version"), &config, ""),
            None
        );

        std::fs::write(base.join("bad.json"), "{ not json").unwrap();
        assert_eq!(
            read_version(VersionSource::Config("bad.json", "version"), &config, ""),
            None
        );

        std::fs::write(base.join("ok.json"), r#"{ "version": "1.2.3", "n": 3 }"#).unwrap();
        assert_eq!(
            read_version(VersionSource::Config("ok.json", "version"), &config, ""),
            Some("1.2.3".to_string())
        );
        assert_eq!(
            read_version(VersionSource::Config("ok.json", "n"), &config, ""),
            None
        );
        assert_eq!(
            read_version(
                VersionSource::Exe(r"resources\package.json", "version"),
                "",
                ""
            ),
            None
        );

        let _ = std::fs::remove_dir_all(&base);
    }
}
