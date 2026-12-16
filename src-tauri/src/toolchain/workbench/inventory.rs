use super::dto::*;
use super::{now_ms, redact};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::time::Duration;

pub struct ToolSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub ecosystem: &'static str,
    pub version_args: &'static [&'static str],
    pub winget: Option<&'static str>,
}

pub const TOOLS: &[ToolSpec] = &[
    ToolSpec {
        id: "node",
        label: "Node.js",
        ecosystem: "javascript",
        version_args: &["--version"],
        winget: Some("OpenJS.NodeJS.LTS"),
    },
    ToolSpec {
        id: "npm",
        label: "npm",
        ecosystem: "javascript",
        version_args: &["--version"],
        winget: None,
    },
    ToolSpec {
        id: "pnpm",
        label: "pnpm",
        ecosystem: "javascript",
        version_args: &["--version"],
        winget: Some("pnpm.pnpm"),
    },
    ToolSpec {
        id: "corepack",
        label: "Corepack",
        ecosystem: "javascript",
        version_args: &["--version"],
        winget: None,
    },
    ToolSpec {
        id: "nvm",
        label: "nvm-windows",
        ecosystem: "javascript",
        version_args: &["version"],
        winget: Some("CoreyButler.NVMforWindows"),
    },
    ToolSpec {
        id: "bun",
        label: "Bun",
        ecosystem: "javascript",
        version_args: &["--version"],
        winget: Some("Oven-sh.Bun"),
    },
    ToolSpec {
        id: "python",
        label: "Python",
        ecosystem: "python",
        version_args: &["--version"],
        winget: None,
    },
    ToolSpec {
        id: "pip",
        label: "pip",
        ecosystem: "python",
        version_args: &["--version"],
        winget: None,
    },
    ToolSpec {
        id: "uv",
        label: "uv",
        ecosystem: "python",
        version_args: &["--version"],
        winget: Some("astral-sh.uv"),
    },
    ToolSpec {
        id: "git",
        label: "Git",
        ecosystem: "git",
        version_args: &["--version"],
        winget: Some("Git.Git"),
    },
    ToolSpec {
        id: "gh",
        label: "GitHub CLI",
        ecosystem: "git",
        version_args: &["--version"],
        winget: Some("GitHub.cli"),
    },
    ToolSpec {
        id: "rustc",
        label: "Rust",
        ecosystem: "rust",
        version_args: &["--version"],
        winget: None,
    },
    ToolSpec {
        id: "cargo",
        label: "Cargo",
        ecosystem: "rust",
        version_args: &["--version"],
        winget: None,
    },
    ToolSpec {
        id: "rustup",
        label: "rustup",
        ecosystem: "rust",
        version_args: &["--version"],
        winget: Some("Rustlang.Rustup"),
    },
    ToolSpec {
        id: "go",
        label: "Go",
        ecosystem: "go",
        version_args: &["version"],
        winget: Some("GoLang.Go"),
    },
    ToolSpec {
        id: "winget",
        label: "WinGet",
        ecosystem: "system",
        version_args: &["--version"],
        winget: None,
    },
];

pub fn spec(id: &str) -> Result<&'static ToolSpec, String> {
    TOOLS
        .iter()
        .find(|t| t.id == id)
        .ok_or_else(|| "不支持的工具".into())
}

pub fn base_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_else(std::env::temp_dir)
}

/// 去掉 Windows 的扩展长度前缀：同一目录可能以 C:\x 或 \\?\C:\x 两种写法出现。
pub fn strip_verbatim(text: &str) -> String {
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        rest.to_string()
    } else if let Some(rest) = text.strip_prefix(r"\\.\") {
        rest.to_string()
    } else {
        text.to_string()
    }
}

pub fn path_key(path: &Path) -> String {
    strip_verbatim(&path.to_string_lossy())
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

/// Deliberately resolves PATH only; a project directory must not shadow a manager.
pub fn resolve_all(id: &str) -> Vec<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    for directory in std::env::split_paths(&path) {
        if !directory.is_absolute() || !seen.insert(path_key(&directory)) {
            continue;
        }
        // PATH 里偶尔出现 \\?\C:\... 的写法，落成正常路径再拼可执行文件，界面才不会重复。
        let directory = PathBuf::from(strip_verbatim(&directory.to_string_lossy()));
        for extension in ["exe", "com", "cmd", "bat"] {
            let candidate = directory.join(format!("{id}.{extension}"));
            if candidate.is_file() {
                found.push(candidate);
                break; // .cmd and .exe in the same directory are not separate installations.
            }
        }
    }
    found
}

pub fn resolve(id: &str) -> Result<PathBuf, String> {
    resolve_all(id)
        .into_iter()
        .next()
        .ok_or_else(|| format!("当前应用 PATH 未找到 {id}。安装后需重启应用，或先修复 PATH。"))
}

pub fn probe(program: &Path, args: &[&str], directory: &Path) -> Result<String, String> {
    let output = probe_output(program, args, directory)?;
    if !output.status.success() {
        return Err(redact(&format!(
            "退出码 {:?}：{}",
            output.status.code(),
            String::from_utf8_lossy(&output.stderr)
        ))
        .chars()
        .take(1500)
        .collect());
    }
    Ok(redact(String::from_utf8_lossy(&output.stdout).trim())
        .chars()
        .take(16000)
        .collect())
}

pub fn probe_output(program: &Path, args: &[&str], directory: &Path) -> Result<Output, String> {
    crate::process::run(
        Command::new(program)
            .args(args)
            .current_dir(directory)
            .env("GOTOOLCHAIN", "local")
            .env("RUSTUP_AUTO_INSTALL", "0")
            .env("COREPACK_ENABLE_NETWORK", "0")
            .env("UV_OFFLINE", "1")
            .env("PIP_DISABLE_PIP_VERSION_CHECK", "1"),
        Duration::from_secs(5),
    )
}

fn child_bins(root: &Path, tail: &str, output: &mut Vec<PathBuf>) {
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.filter_map(Result::ok).take(64) {
            if entry.path().is_dir() {
                output.push(entry.path().join(tail));
            }
        }
    }
}

fn candidates(id: &str) -> Vec<PathBuf> {
    let home = base_dir();
    let local = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("AppData/Local"));
    let roaming = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("AppData/Roaming"));
    let programs = std::env::var_os("ProgramFiles")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("C:/Program Files"));
    let mut directories = vec![
        home.join(".local/bin"),
        home.join("scoop/shims"),
        local.join("Microsoft/WinGet/Links"),
    ];
    match id {
        "node" | "npm" | "pnpm" | "corepack" | "nvm" | "fnm" => {
            directories.extend([
                programs.join("nodejs"),
                roaming.join("npm"),
                local.join("pnpm"),
                roaming.join("nvm"),
                local.join("fnm"),
            ]);
            for variable in ["NVM_HOME", "NVM_SYMLINK", "FNM_DIR", "VOLTA_HOME"] {
                if let Some(path) = std::env::var_os(variable).map(PathBuf::from) {
                    directories.push(path.clone());
                    directories.push(path.join("bin"));
                }
            }
            child_bins(&roaming.join("nvm"), "", &mut directories);
            if let Some(path) = std::env::var_os("NVM_HOME") {
                child_bins(Path::new(&path), "", &mut directories);
            }
            child_bins(
                &roaming.join("fnm/node-versions"),
                "installation",
                &mut directories,
            );
            child_bins(
                &local.join("fnm/node-versions"),
                "installation",
                &mut directories,
            );
            if let Some(path) = std::env::var_os("FNM_DIR") {
                child_bins(
                    &PathBuf::from(path).join("node-versions"),
                    "installation",
                    &mut directories,
                );
            }
        }
        "python" | "pip" | "uv" => {
            child_bins(&local.join("Programs/Python"), "", &mut directories);
            child_bins(&local.join("Programs/Python"), "Scripts", &mut directories);
            // uv 缓存里每个补丁版本一个目录：不作为独立安装实例枚举，
            // 版本由 uv 自己的列表出现在「版本」页。入口只看 PATH 与常见安装目录。
            directories.extend([home.join(".cargo/bin"), home.join(".local/bin")]);
        }
        "rustc" | "cargo" | "rustup" => {
            let cargo_home = std::env::var_os("CARGO_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".cargo"));
            let rustup_home = std::env::var_os("RUSTUP_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".rustup"));
            directories.push(cargo_home.join("bin"));
            child_bins(&rustup_home.join("toolchains"), "bin", &mut directories);
        }
        "go" => {
            directories.push(programs.join("Go/bin"));
            child_bins(&home.join("sdk"), "bin", &mut directories);
        }
        "bun" => directories.push(home.join(".bun/bin")),
        "git" => directories.extend([programs.join("Git/cmd"), local.join("Programs/Git/cmd")]),
        "gh" => directories.push(programs.join("GitHub CLI")),
        _ => {}
    }
    directories
        .into_iter()
        .flat_map(|directory| {
            [
                directory.join(format!("{id}.exe")),
                directory.join(format!("{id}.cmd")),
            ]
        })
        .filter(|path| path.is_file())
        .collect()
}

/// nvm-windows 把全局包放在各版本目录下，例如 ...\\nvm\\v22.20.0\\pnpm.cmd。
pub fn nvm_version_of(path: &str) -> Option<String> {
    let lower = path.to_ascii_lowercase();
    let (start, len) = ["\\nvm\\v", "/nvm/v"]
        .iter()
        .find_map(|marker| lower.find(marker).map(|index| (index, marker.len())))?;
    let rest = &path[start + len..];
    let end = rest.find(['\\', '/']).unwrap_or(rest.len());
    let version = rest[..end].trim();
    if version.is_empty() || !version.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(version.to_string())
}

pub fn manager_hint(path: &Path) -> String {
    let key = path_key(path);
    for (needle, manager) in [
        ("\\node-versions\\", "fnm"),
        ("\\nvm\\", "nvm"),
        ("\\volta\\", "volta"),
        ("\\.volta\\", "volta"),
        ("\\uv\\python\\", "uv"),
        ("\\.rustup\\", "rustup"),
        ("\\.cargo\\bin\\", "cargo/rustup"),
        ("\\scoop\\", "scoop"),
        ("\\winget\\", "winget"),
    ] {
        if key.contains(needle) {
            return manager.into();
        }
    }
    for (variable, manager) in [
        ("NVM_HOME", "nvm"),
        ("NVM_SYMLINK", "nvm"),
        ("FNM_DIR", "fnm"),
        ("RUSTUP_HOME", "rustup"),
    ] {
        if let Some(root) = std::env::var_os(variable).map(PathBuf::from) {
            if key.starts_with(&format!("{}\\", path_key(&root))) {
                return manager.into();
            }
        }
    }
    "external".into()
}

/// 同一版本可能来自多个入口（PATH 命中与安装目录）：按版本合并，保留活动的那条。
pub fn merge_instances_by_version(mut instances: Vec<WorkbenchInstance>) -> Vec<WorkbenchInstance> {
    instances.sort_by_key(|instance| !instance.active);
    let mut versions = HashSet::new();
    instances.retain(|instance| match &instance.version {
        Some(version) => versions.insert(version.clone()),
        None => true,
    });
    instances
}

fn detect_tool(tool: &ToolSpec) -> WorkbenchTool {
    let resolved = resolve_all(tool.id);
    let active = resolved.first().map(|p| path_key(p));
    let mut paths = resolved;
    paths.extend(candidates(tool.id));
    let mut seen = HashSet::new();
    let instances: Vec<_> = paths
        .into_iter()
        .filter(|path| seen.insert(path_key(path.parent().unwrap_or(path))))
        .take(12)
        .enumerate()
        .map(|(index, path)| {
            let is_active = active.as_ref().is_some_and(|key| *key == path_key(&path));
            let store_alias = path_key(&path).contains("\\windowsapps\\python");
            let (status, version, evidence) = if store_alias {
                (
                    "unknown",
                    None,
                    "Windows 应用执行别名；未执行，以免打开商店。请在系统设置检查该别名。".into(),
                )
            } else if index < 4 {
                match probe(&path, tool.version_args, &base_dir()) {
                    Ok(output) if !output.is_empty() => (
                        "ready",
                        output.lines().next().map(str::to_string),
                        format!(
                            "{} {}\n{}",
                            path.display(),
                            tool.version_args.join(" "),
                            output
                        ),
                    ),
                    Ok(_) => (
                        "unknown",
                        None,
                        "命令退出成功，但没有版本输出，无法确认版本。".into(),
                    ),
                    Err(error) => ("error", None, error),
                }
            } else {
                (
                    "discovered",
                    None,
                    "已发现文件；单工具最多执行 4 次版本检查，其余实例未运行。".into(),
                )
            };
            WorkbenchInstance {
                manager: manager_hint(&path),
                path: path.display().to_string(),
                active: is_active,
                status: status.into(),
                version,
                evidence,
            }
        })
        .collect();
    let instances = merge_instances_by_version(instances);
    let status = instances
        .iter()
        .find(|i| i.active)
        .map(|i| i.status.as_str())
        .unwrap_or(if instances.is_empty() {
            "missing"
        } else {
            "off_path"
        });
    WorkbenchTool {
        id: tool.id.into(),
        label: tool.label.into(),
        ecosystem: tool.ecosystem.into(),
        status: status.into(),
        instances,
    }
}

fn add_fact(
    facts: &mut Vec<WorkbenchFact>,
    tools: &[WorkbenchTool],
    id: &str,
    label: &str,
    args: &[&str],
) {
    if let Some(instance) = tools
        .iter()
        .find(|t| t.id == id)
        .and_then(|t| t.instances.iter().find(|i| i.active && i.status == "ready"))
    {
        let result = probe(Path::new(&instance.path), args, &base_dir());
        let status = if result.is_ok() {
            "observed"
        } else {
            "unknown"
        };
        facts.push(WorkbenchFact {
            tool_id: id.into(),
            label: label.into(),
            value: result.unwrap_or_else(|e| e),
            status: status.into(),
        });
    }
}

pub fn issues_for(tools: &[WorkbenchTool], facts: &[WorkbenchFact]) -> Vec<WorkbenchIssue> {
    let mut issues = Vec::new();
    for tool in tools {
        if tool.status == "off_path" {
            let path = tool
                .instances
                .first()
                .map(|i| i.path.clone())
                .unwrap_or_default();
            let current_node = tools
                .iter()
                .find(|t| t.id == "node")
                .and_then(|t| t.instances.iter().find(|i| i.active))
                .and_then(|i| i.version.clone())
                .map(|version| version.trim_start_matches('v').to_string());
            let installed_node = nvm_version_of(&path);
            let isolated = matches!(
                (&installed_node, &current_node),
                (Some(installed), Some(current)) if installed != current
            );
            let (title, detail, action) = if isolated {
                let installed = installed_node.clone().unwrap_or_default();
                let current = current_node.clone().unwrap_or_default();
                (
                    format!(
                        "{} 装在 Node v{} 下，当前使用 v{}",
                        tool.label, installed, current
                    ),
                    format!("{path}\n当前 Node：v{current}"),
                    format!(
                        "nvm 按 Node 版本隔离全局包，切版本后旧目录不再在 PATH。用 Corepack 在当前版本启用，或在当前 Node 下重装 {}；不要把旧版本目录追加进 PATH。",
                        tool.label
                    ),
                )
            } else {
                (
                    format!("{} 已发现，但当前 PATH 不可见", tool.label),
                    path,
                    "检查安装器或管理器的终端初始化；在工具详情核对路径。不要直接追加管理器内部版本目录。".to_string(),
                )
            };
            issues.push(WorkbenchIssue {
                id: format!("{}-off-path", tool.id),
                tool_id: tool.id.clone(),
                severity: "warning".into(),
                title,
                detail,
                action,
            });
        } else if tool.status == "error" || tool.status == "unknown" {
            issues.push(WorkbenchIssue {
                id: format!("{}-probe", tool.id),
                tool_id: tool.id.clone(),
                severity: if tool.status == "error" {
                    "error"
                } else {
                    "warning"
                }
                .into(),
                title: format!("{} 的可用性尚未验证", tool.label),
                detail: tool
                    .instances
                    .iter()
                    .find(|i| i.active)
                    .map(|i| i.evidence.clone())
                    .unwrap_or_default(),
                action: "查看命中路径及版本检查输出，再针对失败原因处理。".into(),
            });
        }
    }
    let pip = tools
        .iter()
        .find(|t| t.id == "pip")
        .and_then(|t| t.instances.iter().find(|i| i.active && i.status == "ready"))
        .and_then(|i| i.version.as_ref());
    let python_pip = facts
        .iter()
        .find(|f| f.label == "Python 对应的 pip" && f.status == "observed")
        .map(|f| &f.value);
    if let (Some(pip), Some(python_pip)) = (pip, python_pip) {
        if pip.trim() != python_pip.trim() {
            issues.push(WorkbenchIssue {
                id: "python-pip-mismatch".into(),
                tool_id: "python".into(),
                severity: "warning".into(),
                title: "pip 与当前 Python 的 pip 输出不一致".into(),
                detail: format!("pip --version: {pip}\npython -m pip --version: {python_pip}"),
                action: "使用目标解释器的完整路径运行 -m pip，避免将依赖装进另一套 Python。".into(),
            });
        }
    }
    issues
}

pub fn scan() -> Result<WorkbenchScan, String> {
    // Four bounded discovery workers, independent of UI and CPU-analysis task pools.
    let chunks: Vec<Vec<WorkbenchTool>> = std::thread::scope(|scope| {
        let handles: Vec<_> = TOOLS
            .chunks(5)
            .map(|chunk| scope.spawn(move || chunk.iter().map(detect_tool).collect::<Vec<_>>()))
            .collect();
        handles
            .into_iter()
            .map(|handle| handle.join().map_err(|_| "工具检测线程异常".to_string()))
            .collect::<Result<_, _>>()
    })?;
    let tools: Vec<_> = chunks.into_iter().flatten().collect();
    let mut facts = Vec::new();
    add_fact(
        &mut facts,
        &tools,
        "python",
        "Python 对应的 pip",
        &["-m", "pip", "--version"],
    );
    add_fact(
        &mut facts,
        &tools,
        "rustup",
        "已安装 Rust 工具链",
        &["toolchain", "list"],
    );
    add_fact(
        &mut facts,
        &tools,
        "rustup",
        "Rust 生效工具链与来源",
        &["show", "active-toolchain"],
    );
    add_fact(
        &mut facts,
        &tools,
        "go",
        "Go 本机环境（GOTOOLCHAIN=local）",
        &[
            "env",
            "-json",
            "GOVERSION",
            "GOROOT",
            "GOPATH",
            "GOPROXY",
            "GOSUMDB",
            "GOTOOLCHAIN",
        ],
    );
    add_fact(&mut facts, &tools, "nvm", "nvm 已安装版本", &["list"]);
    add_fact(
        &mut facts,
        &tools,
        "uv",
        "uv 已安装 Python",
        &["python", "list", "--only-installed"],
    );
    let issues = issues_for(&tools, &facts);
    let audit = super::super::path_governance::analyze_path_governance();
    let path_entries = audit
        .process
        .entries
        .into_iter()
        .map(|entry| WorkbenchPath {
            index: entry.index,
            path: entry.raw,
            exists: entry.exists,
            duplicate: entry.is_duplicate,
        })
        .collect();
    Ok(WorkbenchScan { checked_at_ms: now_ms(), context: "应用进程 PATH；不加载 Shell 配置。版本检查在用户目录运行，禁用自动下载；不代表已打开终端或项目环境。".into(), directory: base_dir().display().to_string(), tools, issues, facts, path_entries })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "read-only local environment smoke test, run explicitly"]
    fn local_environment_scan_smoke() {
        let result = scan().unwrap();
        assert_eq!(result.tools.len(), TOOLS.len());
        assert!(result
            .tools
            .iter()
            .any(|tool| tool.id == "rustc" && tool.status == "ready"));
        if let Ok(path) = std::env::var("LML_WORKBENCH_SCAN_OUTPUT") {
            std::fs::write(path, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        }
    }
    #[test]
    #[cfg(windows)]
    fn cmd_probe_preserves_arguments_directory_and_offline_environment() {
        let directory =
            std::env::temp_dir().join(format!("lml-probe-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&directory).unwrap();
        let program = directory.join("test probe.cmd");
        std::fs::write(&program, "@echo off\r\necho %~1\r\necho %CD%\r\necho %GOTOOLCHAIN% %COREPACK_ENABLE_NETWORK% %UV_OFFLINE%\r\n").unwrap();
        let output = probe(&program, &["argument with spaces"], &directory).unwrap();
        assert!(output.contains("argument with spaces"));
        assert!(output.contains(&directory.display().to_string()));
        assert!(output.contains("local 0 1"));
        std::fs::remove_file(program).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn missing_optional_tools_and_multiple_installations_are_not_faults() {
        let tools = vec![WorkbenchTool {
            id: "go".into(),
            label: "Go".into(),
            ecosystem: "go".into(),
            status: "missing".into(),
            instances: vec![],
        }];
        assert!(issues_for(&tools, &[]).is_empty());
    }
    #[test]
    fn nvm_version_isolation_is_parsed_from_version_directories() {
        assert_eq!(
            nvm_version_of("D:\\Programs\\nvm\\v22.20.0\\pnpm.cmd").as_deref(),
            Some("22.20.0")
        );
        assert_eq!(
            nvm_version_of("C:\\Users\\me\\AppData\\Roaming\\nvm\\v20.11.0\\npm.cmd").as_deref(),
            Some("20.11.0")
        );
        assert_eq!(nvm_version_of("C:\\Program Files\\nodejs\\npm.cmd"), None);
        assert_eq!(nvm_version_of("D:\\Library\\nvm4w\\nodejs\\pnpm.cmd"), None);
    }

    #[test]
    fn off_path_tool_in_another_nvm_version_reports_isolation() {
        let tools = vec![
            WorkbenchTool {
                id: "node".into(),
                label: "Node.js".into(),
                ecosystem: "javascript".into(),
                status: "ready".into(),
                instances: vec![WorkbenchInstance {
                    path: "D:\\Library\\nvm4w\\nodejs\\node.exe".into(),
                    version: Some("v22.24.0".into()),
                    manager: "nvm".into(),
                    active: true,
                    status: "ready".into(),
                    evidence: String::new(),
                }],
            },
            WorkbenchTool {
                id: "pnpm".into(),
                label: "pnpm".into(),
                ecosystem: "javascript".into(),
                status: "off_path".into(),
                instances: vec![WorkbenchInstance {
                    path: "D:\\Programs\\nvm\\v22.20.0\\pnpm.cmd".into(),
                    version: Some("11.24.0".into()),
                    manager: "nvm".into(),
                    active: false,
                    status: "off_path".into(),
                    evidence: String::new(),
                }],
            },
        ];
        let issues = issues_for(&tools, &[]);
        let issue = issues.iter().find(|i| i.tool_id == "pnpm").unwrap();
        assert!(issue.title.contains("v22.20.0"));
        assert!(issue.title.contains("v22.24.0"));
        assert!(issue.action.contains("Corepack"));
    }

    #[test]
    fn verbatim_paths_normalize_to_the_same_installation() {
        assert_eq!(
            strip_verbatim(r"\\?\C:\Users\me\.bun\bin\bun.exe"),
            r"C:\Users\me\.bun\bin\bun.exe"
        );
        assert_eq!(
            strip_verbatim(r"\\?\UNC\server\share\bun.exe"),
            r"\\server\share\bun.exe"
        );
        assert_eq!(
            path_key(Path::new(r"\\?\C:\Users\me\.bun\bin")),
            path_key(Path::new(r"C:\Users\me\.bun\bin"))
        );
        assert_eq!(
            strip_verbatim(r"C:\Program Files\bun.exe"),
            r"C:\Program Files\bun.exe"
        );
    }

    #[test]
    fn duplicate_versions_merge_into_the_active_entry() {
        let instance = |path: &str, version: Option<&str>, active: bool| WorkbenchInstance {
            path: path.into(),
            version: version.map(str::to_string),
            manager: "uv".into(),
            active,
            status: "ready".into(),
            evidence: String::new(),
        };
        let merged = merge_instances_by_version(vec![
            instance("C:\\Python\\python.exe", Some("Python 3.12.10"), false),
            instance(
                "C:\\Users\\me\\.local\\bin\\python.exe",
                Some("Python 3.12.10"),
                true,
            ),
            instance("C:\\other\\python.exe", None, false),
            instance("C:\\other2\\python.exe", None, false),
        ]);
        assert_eq!(merged.len(), 3);
        assert!(merged[0].active);
        assert_eq!(merged[0].path, "C:\\Users\\me\\.local\\bin\\python.exe");
        assert_eq!(
            merged.iter().filter(|item| item.version.is_none()).count(),
            2
        );
    }

    #[test]
    fn catalogue_includes_rust_and_go_and_unique_ids() {
        assert_eq!(
            TOOLS.iter().map(|t| t.id).collect::<HashSet<_>>().len(),
            TOOLS.len()
        );
        assert_eq!(spec("go").unwrap().version_args, &["version"]);
        assert_eq!(spec("rustc").unwrap().ecosystem, "rust");
        assert!(spec("powershell -command bad").is_err());
    }
    #[test]
    fn path_hints_do_not_claim_winget_ownership_for_program_files() {
        assert_eq!(
            manager_hint(Path::new("C:/Program Files/Go/bin/go.exe")),
            "external"
        );
        assert_eq!(
            manager_hint(Path::new(
                "C:/Users/A/.rustup/toolchains/stable/bin/rustc.exe"
            )),
            "rustup"
        );
    }
}
