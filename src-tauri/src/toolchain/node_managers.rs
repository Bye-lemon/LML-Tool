//! 其它 Node 版本管理器（fnm / Volta）只读检测与告警。

use super::detect::where_exe;

pub fn node_manager_warnings() -> Vec<String> {
    let mut warnings = Vec::new();

    if std::env::var("FNM_DIR").is_ok() || where_exe("fnm").first().is_some() {
        warnings.push(
            "检测到 fnm（Fast Node Manager），可能与 nvm-windows 或其它 Node 安装共存".to_string(),
        );
    }
    if std::env::var("VOLTA_HOME").is_ok() || where_exe("volta").first().is_some() {
        warnings.push(
            "检测到 Volta，可能与 nvm-windows 或其它 Node 安装共存".to_string(),
        );
    }

    for path in where_exe("node") {
        let lower = path.to_lowercase();
        if lower.contains("\\fnm\\") || lower.contains("/fnm/") || lower.contains(".fnm") {
            warnings.push(format!("当前 node 可执行文件来自 fnm: {path}"));
        }
        if lower.contains("\\volta\\") || lower.contains("/volta/") {
            warnings.push(format!("当前 node 可执行文件来自 Volta: {path}"));
        }
    }

    warnings
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warnings_empty_when_no_managers() {
        // 仅验证函数可调用；具体环境依赖本机 PATH
        let _ = node_manager_warnings();
    }
}
