//! 定位 ssh.exe：端口转发和远程终端共用同一份解析。

use std::path::{Path, PathBuf};

pub(crate) fn locate() -> Result<PathBuf, String> {
    if let Ok(windir) = std::env::var("WINDIR") {
        let candidate = Path::new(&windir)
            .join("System32")
            .join("OpenSSH")
            .join("ssh.exe");
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join("ssh.exe");
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    Err("未找到 ssh.exe：请在「设置 → 可选功能」安装 OpenSSH 客户端，或把 Git 自带的 ssh 加入 PATH。".into())
}
