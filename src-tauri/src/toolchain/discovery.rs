//! 工具发现：PATH 解析 + 常见安装路径探测。

use std::path::{Path, PathBuf};

use super::detect::{first_line, run_command, where_exe};
use super::dto::{DevEnvironmentDto, DiscoveredToolDto, PathSnapshotDto};
use super::python::{analyze_pip_match, detect_python_installs};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ToolVisibility {
    InPath,
    OffPath,
    NotFound,
}

impl ToolVisibility {
    fn as_str(self) -> &'static str {
        match self {
            Self::InPath => "in_path",
            Self::OffPath => "off_path",
            Self::NotFound => "not_found",
        }
    }
}

struct ToolSpec {
    name: &'static str,
    ecosystem: &'static str,
    version_args: &'static [&'static str],
    candidates: Vec<PathBuf>,
}

fn home_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

fn local_app_data() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA").ok().map(PathBuf::from)
}

fn program_files() -> Option<PathBuf> {
    std::env::var("ProgramFiles").ok().map(PathBuf::from)
}

fn normalize_path_key(path: &str) -> String {
    path.replace('/', "\\").to_lowercase()
}

fn paths_same(a: &str, b: &str) -> bool {
    normalize_path_key(a) == normalize_path_key(b)
}

fn path_in_list(path: &str, list: &[String]) -> bool {
    list.iter().any(|p| paths_same(p, path))
}

fn version_at(program: &str, args: &[&str]) -> Option<String> {
    run_command(program, args)
        .ok()
        .filter(|o| o.success)
        .and_then(|o| first_line(&o.stdout))
}

fn discover_one(spec: &ToolSpec) -> DiscoveredToolDto {
    let in_path_list = where_exe(spec.name);
    let in_path = in_path_list.first().cloned();

    let mut off_path = None;
    for candidate in &spec.candidates {
        if candidate.is_file() {
            let s = candidate.display().to_string();
            if !path_in_list(&s, &in_path_list) {
                off_path = Some(s);
                break;
            }
        }
    }

    let visibility = if in_path.is_some() {
        ToolVisibility::InPath
    } else if off_path.is_some() {
        ToolVisibility::OffPath
    } else {
        ToolVisibility::NotFound
    };

    let exec_path = in_path.clone().or_else(|| off_path.clone());
    let version = exec_path
        .as_ref()
        .and_then(|p| version_at(p, spec.version_args));

    let path_dir_hint = off_path
        .as_ref()
        .and_then(|p| Path::new(p).parent().map(|d| d.display().to_string()));

    let hint = match visibility {
        ToolVisibility::OffPath => Some(format!(
            "{} 已安装在 {}，但当前 PATH 中不可见。可将 {} 加入用户 PATH，或新开安装器配置的终端后重试。",
            spec.name,
            off_path.as_deref().unwrap_or(""),
            path_dir_hint.as_deref().unwrap_or("其 bin 目录"),
        )),
        ToolVisibility::NotFound => Some(format!(
            "未在 PATH 或常见安装目录找到 {}。请前往工具安装页或官方渠道安装。",
            spec.name
        )),
        ToolVisibility::InPath => None,
    };

    DiscoveredToolDto {
        name: spec.name.to_string(),
        ecosystem: spec.ecosystem.to_string(),
        visibility: visibility.as_str().to_string(),
        path: exec_path,
        path_in_path: in_path,
        path_off_path: off_path,
        path_dir_hint,
        version,
        hint,
    }
}

fn node_candidates() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(sym) = std::env::var("NVM_SYMLINK") {
        if !sym.is_empty() {
            paths.push(PathBuf::from(sym).join("node.exe"));
        }
    }
    if let Some(pf) = program_files() {
        paths.push(pf.join("nodejs").join("node.exe"));
    }
    paths.push(home_dir().join(".fnm").join("current").join("node.exe"));
    paths.push(home_dir().join(".volta").join("bin").join("node.exe"));
    paths
}

fn bun_bin_candidates(exe: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let home = home_dir();
    paths.push(home.join(".bun").join("bin").join(exe));
    if let Some(local) = local_app_data() {
        paths.push(local.join("bun").join("bin").join(exe));
    }
    paths
}

fn git_candidates(exe: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(pf) = program_files() {
        paths.push(pf.join("Git").join("bin").join(exe));
        paths.push(pf.join("Git").join("cmd").join(exe));
    }
    paths.push(
        home_dir()
            .join("scoop")
            .join("apps")
            .join("git")
            .join("current")
            .join("bin")
            .join(exe),
    );
    paths
}

fn python_candidates() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(local) = local_app_data() {
        paths.push(
            local
                .join("Programs")
                .join("Python")
                .join("Python312")
                .join("python.exe"),
        );
        paths.push(
            local
                .join("Programs")
                .join("Python")
                .join("Python311")
                .join("python.exe"),
        );
    }
    if let Some(pf) = program_files() {
        paths.push(pf.join("Python312").join("python.exe"));
        paths.push(pf.join("Python311").join("python.exe"));
    }
    paths
}

fn build_tool_specs() -> Vec<ToolSpec> {
    let node_cands = node_candidates();
    let python_cands = python_candidates();

    vec![
        ToolSpec {
            name: "node",
            ecosystem: "node",
            version_args: &["-v"],
            candidates: node_cands.clone(),
        },
        ToolSpec {
            name: "npm",
            ecosystem: "node",
            version_args: &["-v"],
            candidates: node_cands
                .iter()
                .filter_map(|p| p.parent().map(|d| d.join("npm.cmd")))
                .collect(),
        },
        ToolSpec {
            name: "pnpm",
            ecosystem: "node",
            version_args: &["-v"],
            candidates: node_cands
                .iter()
                .filter_map(|p| p.parent().map(|d| d.join("pnpm.cmd")))
                .collect(),
        },
        ToolSpec {
            name: "yarn",
            ecosystem: "node",
            version_args: &["-v"],
            candidates: node_cands
                .iter()
                .filter_map(|p| p.parent().map(|d| d.join("yarn.cmd")))
                .collect(),
        },
        ToolSpec {
            name: "corepack",
            ecosystem: "node",
            version_args: &["--version"],
            candidates: node_cands
                .iter()
                .filter_map(|p| p.parent().map(|d| d.join("corepack.cmd")))
                .collect(),
        },
        ToolSpec {
            name: "python",
            ecosystem: "python",
            version_args: &["--version"],
            candidates: python_cands.clone(),
        },
        ToolSpec {
            name: "pip",
            ecosystem: "python",
            version_args: &["--version"],
            candidates: python_cands
                .iter()
                .filter_map(|p| p.parent().map(|d| d.join("Scripts").join("pip.exe")))
                .collect(),
        },
        ToolSpec {
            name: "uv",
            ecosystem: "python",
            version_args: &["--version"],
            candidates: {
                let mut c = python_cands
                    .iter()
                    .filter_map(|p| p.parent().map(|d| d.join("Scripts").join("uv.exe")))
                    .collect::<Vec<_>>();
                c.push(home_dir().join(".local").join("bin").join("uv.exe"));
                c.push(home_dir().join(".cargo").join("bin").join("uv.exe"));
                c
            },
        },
        ToolSpec {
            name: "poetry",
            ecosystem: "python",
            version_args: &["--version"],
            candidates: vec![
                home_dir().join(".local").join("bin").join("poetry.exe"),
                local_app_data()
                    .map(|l| {
                        l.join("pypoetry")
                            .join("venv")
                            .join("Scripts")
                            .join("poetry.exe")
                    })
                    .unwrap_or_else(|| PathBuf::from("poetry.exe")),
            ],
        },
        ToolSpec {
            name: "bun",
            ecosystem: "bun",
            version_args: &["--version"],
            candidates: bun_bin_candidates("bun.exe"),
        },
        ToolSpec {
            name: "bunx",
            ecosystem: "bun",
            version_args: &["--version"],
            candidates: bun_bin_candidates("bunx.exe"),
        },
        ToolSpec {
            name: "git",
            ecosystem: "git",
            version_args: &["--version"],
            candidates: git_candidates("git.exe"),
        },
        ToolSpec {
            name: "gh",
            ecosystem: "git",
            version_args: &["--version"],
            candidates: git_candidates("gh.exe"),
        },
    ]
}

fn build_path_snapshot() -> PathSnapshotDto {
    let process_path = crate::env::read_process_env("PATH").unwrap_or_default();
    let user_path = crate::env::read_user_env("PATH");
    let entries: Vec<String> = process_path
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();

    let entry_count = entries.len();

    PathSnapshotDto {
        process_path_entries: entries,
        user_path,
        entry_count,
    }
}

pub fn discover_all_tools() -> Vec<DiscoveredToolDto> {
    build_tool_specs().iter().map(discover_one).collect()
}

pub fn detect_dev_environment() -> DevEnvironmentDto {
    let path_snapshot = build_path_snapshot();
    let path_governance = super::path_governance::analyze_path_governance();
    let tools = discover_all_tools();
    let mut warnings = Vec::new();

    if path_governance.process.duplicate_count > 0 {
        warnings.push(format!(
            "当前进程 PATH 含 {} 个重复项",
            path_governance.process.duplicate_count
        ));
    }
    if path_governance.process.missing_count > 0 {
        warnings.push(format!(
            "当前进程 PATH 含 {} 个失效目录",
            path_governance.process.missing_count
        ));
    }
    if let Some(user) = &path_governance.user {
        if user.duplicate_count > 0 {
            warnings.push(format!("用户 PATH 含 {} 个重复项", user.duplicate_count));
        }
        if user.missing_count > 0 {
            warnings.push(format!("用户 PATH 含 {} 个失效目录", user.missing_count));
        }
    }

    let mut py_warnings = Vec::new();
    let python_installs = detect_python_installs(&mut py_warnings);
    warnings.extend(py_warnings);

    let (effective, path_default, preferred, resolve_warnings) =
        super::python::resolve_effective_python(&python_installs);
    warnings.extend(resolve_warnings);

    let pip_match = analyze_pip_match(&effective, &mut warnings);

    DevEnvironmentDto {
        path_snapshot,
        path_governance,
        tools,
        python_install_count: python_installs.len(),
        default_python: effective,
        preferred_python: preferred,
        path_default_python: path_default,
        pip_match,
        warnings,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn visibility_strings() {
        assert_eq!(ToolVisibility::InPath.as_str(), "in_path");
        assert_eq!(ToolVisibility::OffPath.as_str(), "off_path");
        assert_eq!(ToolVisibility::NotFound.as_str(), "not_found");
    }

    #[test]
    fn paths_same_windows() {
        assert!(paths_same("C:\\foo\\bun.exe", "c:/foo/bun.exe"));
        assert!(!paths_same("C:\\foo\\a.exe", "C:\\bar\\a.exe"));
    }

    #[test]
    fn bun_candidates_include_home() {
        let specs = build_tool_specs();
        let bun = specs.iter().find(|s| s.name == "bun").expect("bun spec");
        assert!(!bun.candidates.is_empty());
    }
}
