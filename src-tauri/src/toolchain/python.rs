//! Python 生态检测（I）。

use std::path::{Path, PathBuf};

use super::config::read_preferred_python;
use super::detect::{first_line, run_command, where_exe};
use super::dto::{PipMatchDto, PypiLayerDto, PythonEcosystemDto, PythonInstallDto, ToolVersionDto};
use super::path_util::paths_same;
use super::python_path::is_preferred_path_applied;
use crate::env::read_effective_env;

pub fn detect_python_ecosystem(project_dir: Option<&Path>) -> PythonEcosystemDto {
    let mut warnings = Vec::new();
    let mut python_installs = detect_python_installs(&mut warnings);
    let (effective, path_default, preferred, resolve_warnings) =
        resolve_effective_python(&python_installs);
    warnings.extend(resolve_warnings);

    for install in &mut python_installs {
        install.is_preferred = effective
            .as_ref()
            .is_some_and(|p| paths_match_python(&install.path, p));
    }

    let tools = detect_python_tools(&effective);
    let pip_match = analyze_pip_match(&effective, &mut warnings);
    let pypi_layers = collect_pypi_layers(project_dir);
    let effective_pypi = pypi_layers
        .iter()
        .find(|l| l.value.as_ref().is_some_and(|v| !v.is_empty()))
        .and_then(|l| l.value.clone());

    if python_installs.is_empty() {
        warnings.push("未检测到 Python 安装".to_string());
    }

    let path_applied = preferred
        .as_ref()
        .is_some_and(|p| is_preferred_path_applied(p));

    PythonEcosystemDto {
        python_installs,
        default_python: effective.clone(),
        preferred_python: preferred,
        path_default_python: path_default,
        path_applied,
        tools,
        pip_match,
        pypi_layers,
        effective_pypi,
        warnings,
    }
}

pub(crate) fn resolve_effective_python(
    installs: &[PythonInstallDto],
) -> (Option<String>, Option<String>, Option<String>, Vec<String>) {
    resolve_python_with_preference(installs, read_preferred_python())
}

fn resolve_python_with_preference(
    installs: &[PythonInstallDto],
    config_preferred: Option<String>,
) -> (Option<String>, Option<String>, Option<String>, Vec<String>) {
    let mut warnings = Vec::new();
    let path_default = installs.first().map(|p| p.path.clone());

    let effective = if let Some(ref pref) = config_preferred {
        if is_windows_store_alias(pref) {
            warnings.push("配置的首选 Python 为 Store 别名，已忽略".to_string());
            path_default.clone()
        } else if !Path::new(pref).is_file() {
            warnings.push(format!("配置的首选 Python 不存在: {pref}"));
            path_default.clone()
        } else if installs.iter().any(|i| paths_match_python(&i.path, pref)) {
            Some(pref.clone())
        } else {
            warnings.push(format!("配置的首选 Python 不在当前检测结果中: {pref}"));
            Some(pref.clone())
        }
    } else {
        path_default.clone()
    };

    (effective, path_default, config_preferred, warnings)
}

pub(crate) fn paths_match_python(a: &str, b: &str) -> bool {
    normalize_path(a) == normalize_path(b)
}

pub(crate) fn effective_python_executable() -> Option<String> {
    let mut warnings = Vec::new();
    let installs = detect_python_installs(&mut warnings);
    let (effective, _, _, _) = resolve_effective_python(&installs);
    effective
}

pub(crate) fn is_windows_store_alias(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.contains("windowsapps") && lower.contains("python")
}

pub(crate) fn detect_python_installs(warnings: &mut Vec<String>) -> Vec<PythonInstallDto> {
    let mut installs = Vec::new();

    if let Ok(out) = run_command("py", &["-0p"]) {
        if out.success {
            for line in out.stdout.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('-') {
                    continue;
                }
                let path = trimmed
                    .split_whitespace()
                    .last()
                    .unwrap_or(trimmed)
                    .trim()
                    .to_string();
                if path.is_empty() {
                    continue;
                }
                let store = is_windows_store_alias(&path);
                if store {
                    warnings.push(format!("检测到 Windows Store Python 别名: {path}"));
                }
                installs.push(PythonInstallDto {
                    path: path.clone(),
                    version: python_version_at(&path),
                    is_store_alias: store,
                    is_preferred: false,
                });
            }
        }
    }

    if installs.is_empty() {
        for path in where_exe("python") {
            let store = is_windows_store_alias(&path);
            if store {
                warnings.push(format!("检测到 Windows Store Python 别名: {path}"));
            }
            installs.push(PythonInstallDto {
                path: path.clone(),
                version: python_version_at(&path),
                is_store_alias: store,
                is_preferred: false,
            });
        }
    }

    installs
}

fn python_version_at(python: &str) -> Option<String> {
    run_command(python, &["--version"])
        .ok()
        .filter(|o| o.success)
        .and_then(|o| {
            if !o.stdout.is_empty() {
                Some(o.stdout.clone())
            } else {
                first_line(&o.stderr)
            }
        })
}

fn detect_python_tools(default_python: &Option<String>) -> Vec<ToolVersionDto> {
    let specs: [(&str, &[&str]); 4] = [
        ("pip", &["--version"]),
        ("uv", &["--version"]),
        ("poetry", &["--version"]),
        ("virtualenv", &["--version"]),
    ];
    let mut tools = Vec::new();
    for (name, args) in specs {
        let paths = if name == "pip" {
            where_exe("pip")
        } else {
            where_exe(name)
        };
        let path = paths.first().cloned();
        let version = if name == "virtualenv" {
            default_python.as_ref().and_then(|py| {
                run_command(py, &["-m", "virtualenv", "--version"])
                    .ok()
                    .filter(|o| o.success)
                    .and_then(|o| first_line(&o.stdout))
            })
        } else if name == "pip" {
            path.as_ref()
                .and_then(|p| {
                    run_command(p, args)
                        .ok()
                        .filter(|o| o.success)
                        .and_then(|o| first_line(&o.stdout).or_else(|| first_line(&o.stderr)))
                })
                .or_else(|| {
                    default_python.as_ref().and_then(|py| {
                        run_command(py, &["-m", "pip", "--version"])
                            .ok()
                            .filter(|o| o.success)
                            .and_then(|o| first_line(&o.stdout).or_else(|| first_line(&o.stderr)))
                    })
                })
        } else {
            path.as_ref().and_then(|_| {
                run_command(name, args)
                    .ok()
                    .filter(|o| o.success)
                    .and_then(|o| first_line(&o.stdout))
            })
        };
        let available = !paths.is_empty() || version.is_some();
        tools.push(ToolVersionDto {
            name: name.to_string(),
            path,
            version,
            available,
        });
    }
    tools
}

pub(crate) fn analyze_pip_match(
    default_python: &Option<String>,
    warnings: &mut Vec<String>,
) -> PipMatchDto {
    let pip_paths = where_exe("pip");
    let pip_path = pip_paths.first().cloned();

    let python_pip_path = default_python.as_ref().and_then(|py| {
        run_command(py, &["-m", "pip", "--version"])
            .ok()
            .filter(|o| o.success)
            .and_then(|o| parse_pip_version_path(&o.stdout))
    });

    let matched = pip_paths_consistent(&pip_path, &python_pip_path, default_python.as_deref());

    if !matched {
        warnings.push(format!(
            "pip 与首选 Python 不一致: where pip={pip_path:?}, python -m pip 包路径={python_pip_path:?}"
        ));
    }

    let detail = if matched {
        "PATH 中的 pip 与首选 Python 的 pip 属于同一安装".to_string()
    } else {
        "PATH 中的 pip 可执行文件与首选 Python 的 pip 包不在同一安装目录".to_string()
    };

    PipMatchDto {
        pip_path,
        python_pip_path,
        matched,
        detail,
    }
}

/// `where pip` 指向 Scripts 下的 pip*.exe；`python -m pip` 指向 Lib/site-packages/pip 包目录。
fn pip_paths_consistent(
    pip_exe: &Option<String>,
    pip_module: &Option<String>,
    python_exe: Option<&str>,
) -> bool {
    match (pip_exe.as_deref(), pip_module.as_deref(), python_exe) {
        (None, None, _) => true,
        (None, Some(_), Some(_)) => true,
        (Some(pip), None, Some(py)) => pip_exe_belongs_to_install(pip, py),
        (Some(pip), Some(module), Some(py)) => {
            pip_exe_belongs_to_install(pip, py) && pip_module_belongs_to_install(module, py)
        }
        (Some(_), Some(_), None) => false,
        (None, Some(_), None) => true,
        (Some(_), None, None) => false,
    }
}

fn python_install_root(python_exe: &str) -> Option<PathBuf> {
    Path::new(python_exe).parent().map(Path::to_path_buf)
}

fn pip_exe_belongs_to_install(pip_exe: &str, python_exe: &str) -> bool {
    let install_root = match python_install_root(python_exe) {
        Some(root) => root,
        None => return false,
    };
    let scripts_dir = install_root.join("Scripts");
    let pip_path = Path::new(pip_exe);
    let in_scripts = pip_path.parent().is_some_and(|parent| {
        paths_same(
            &parent.display().to_string(),
            &scripts_dir.display().to_string(),
        )
    });
    if !in_scripts {
        return false;
    }
    pip_path
        .file_stem()
        .is_some_and(|name| name.to_string_lossy().starts_with("pip"))
}

fn pip_module_belongs_to_install(pip_module: &str, python_exe: &str) -> bool {
    let install_root = match python_install_root(python_exe) {
        Some(root) => root,
        None => return false,
    };
    let system_site = install_root.join("Lib").join("site-packages");
    let module_path = Path::new(pip_module);

    if pip_module_under_site(module_path, &system_site) {
        return true;
    }

    // Windows 用户级 site-packages：%APPDATA%\Python\Python312\site-packages（pip install --user）
    if let Some(user_site) = python_user_site_packages(python_exe) {
        if pip_module_under_site(module_path, &user_site) {
            return true;
        }
    }

    false
}

fn pip_module_under_site(module_path: &Path, site_packages: &Path) -> bool {
    if module_path.is_dir() && module_path.starts_with(site_packages) {
        return module_path
            .file_name()
            .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case("pip"));
    }
    normalize_path(&module_path.display().to_string()).starts_with(&normalize_path(
        &site_packages.join("pip").display().to_string(),
    ))
}

fn python_user_site_packages(python_exe: &str) -> Option<PathBuf> {
    run_command(
        python_exe,
        &["-c", "import site; print(site.getusersitepackages())"],
    )
    .ok()
    .filter(|o| o.success)
    .and_then(|o| {
        let line = first_line(&o.stdout)?.trim().to_string();
        if line.is_empty() {
            None
        } else {
            Some(PathBuf::from(line))
        }
    })
}

/// 从 `pip 24.0 from C:\...\site-packages\pip (python 3.12)` 提取路径。
pub(crate) fn parse_pip_version_path(stdout: &str) -> Option<String> {
    let line = stdout.lines().next()?.trim();
    let lower = line.to_lowercase();
    let from_idx = lower.find(" from ")?;
    let rest = &line[from_idx + 6..];
    let end = rest
        .find(" (python")
        .or_else(|| rest.find(" ("))
        .unwrap_or(rest.len());
    let path = rest[..end].trim();
    if path.is_empty() {
        None
    } else {
        Some(path.to_string())
    }
}

fn normalize_path(p: &str) -> String {
    p.replace('/', "\\").to_lowercase()
}

fn pip_ini_path() -> PathBuf {
    dirs::home_dir()
        .map(|h| {
            h.join("AppData")
                .join("Roaming")
                .join("pip")
                .join("pip.ini")
        })
        .unwrap_or_else(|| PathBuf::from("pip.ini"))
}

fn read_ini_value(path: &PathBuf, key: &str) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    let section_key = key.to_lowercase();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.starts_with(';') {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if lower.starts_with(&format!("{section_key}=")) {
            let v = trimmed.split_once('=')?.1.trim().to_string();
            if !v.is_empty() {
                return Some(v);
            }
        }
    }
    None
}

pub(crate) fn collect_pypi_layers(project_dir: Option<&Path>) -> Vec<PypiLayerDto> {
    let mut layers = Vec::new();

    for (var, priority, source) in [
        ("PIP_INDEX_URL", 1u8, "HKCU/process PIP_INDEX_URL"),
        ("PIP_TRUSTED_HOST", 2u8, "PIP_TRUSTED_HOST"),
        ("UV_INDEX_URL", 3u8, "UV_INDEX_URL"),
        ("UV_DEFAULT_INDEX", 4u8, "UV_DEFAULT_INDEX"),
    ] {
        if let Some(v) = read_effective_env(var) {
            layers.push(PypiLayerDto {
                source: source.to_string(),
                path: None,
                value: Some(v),
                priority,
            });
        }
    }

    let pip_ini = pip_ini_path();
    if let Some(v) = read_ini_value(&pip_ini, "index-url") {
        layers.push(PypiLayerDto {
            source: "pip.ini index-url".into(),
            path: Some(pip_ini.display().to_string()),
            value: Some(v),
            priority: 5,
        });
    }

    if let Some((path, url)) = read_uv_toml_index(user_uv_toml_path()) {
        layers.push(PypiLayerDto {
            source: "uv.toml index".into(),
            path: Some(path),
            value: Some(url),
            priority: 6,
        });
    }

    if let Some(dir) = project_dir {
        let project_uv = dir.join("uv.toml");
        if let Some((path, url)) = read_uv_toml_index(project_uv) {
            layers.push(PypiLayerDto {
                source: "project uv.toml index".into(),
                path: Some(path),
                value: Some(url),
                priority: 7,
            });
        }
        if let Some((path, url)) = read_poetry_pyproject_source(&dir.join("pyproject.toml")) {
            layers.push(PypiLayerDto {
                source: "poetry pyproject source".into(),
                path: Some(path),
                value: Some(url),
                priority: 8,
            });
        }
    }

    if let Some(stdout) = run_pip_config_list_stdout() {
        for (scope, key, value) in parse_pip_config_list(&stdout) {
            if key == "index-url" && !value.is_empty() {
                layers.push(PypiLayerDto {
                    source: format!("pip config list ({scope}.index-url)"),
                    path: None,
                    value: Some(value),
                    priority: 9,
                });
            }
        }
    }

    if !where_exe("poetry").is_empty() {
        if let Ok(out) = run_command("poetry", &["config", "repositories", "--list"]) {
            if out.success {
                if let Some(url) = parse_poetry_repositories_list(&out.stdout) {
                    layers.push(PypiLayerDto {
                        source: "poetry config repositories".into(),
                        path: None,
                        value: Some(url),
                        priority: 10,
                    });
                }
            }
        }
    }

    layers.sort_by_key(|l| l.priority);
    layers
}

fn user_uv_toml_path() -> PathBuf {
    std::env::var("APPDATA")
        .map(PathBuf::from)
        .map(|p| p.join("uv").join("uv.toml"))
        .unwrap_or_else(|_| PathBuf::from("uv.toml"))
}

fn run_pip_config_list_stdout() -> Option<String> {
    if let Some(pip) = where_exe("pip").into_iter().next() {
        if let Ok(out) = run_command(&pip, &["config", "list"]) {
            if out.success {
                return Some(out.stdout);
            }
        }
    }
    if let Some(py) = where_exe("python").into_iter().next() {
        if let Ok(out) = run_command(&py, &["-m", "pip", "config", "list"]) {
            if out.success {
                return Some(out.stdout);
            }
        }
    }
    None
}

/// 从 uv.toml 读取 `index-url` 或 `default-index`。
pub(crate) fn parse_uv_toml_index(content: &str) -> Option<String> {
    let parsed: toml::Value = toml::from_str(content).ok()?;
    for key in ["index-url", "default-index", "index_url", "default_index"] {
        if let Some(v) = parsed.get(key).and_then(|v| v.as_str()) {
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    if let Some(pip) = parsed.get("pip").and_then(|v| v.as_table()) {
        for key in ["index-url", "index_url"] {
            if let Some(v) = pip.get(key).and_then(|v| v.as_str()) {
                if !v.is_empty() {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

fn read_uv_toml_index(path: PathBuf) -> Option<(String, String)> {
    if !path.is_file() {
        return None;
    }
    let content = std::fs::read_to_string(&path).ok()?;
    let url = parse_uv_toml_index(&content)?;
    Some((path.display().to_string(), url))
}

/// 解析 `pip config list` 输出，如 `global.index-url='https://...'`。
pub(crate) fn parse_pip_config_list(stdout: &str) -> Vec<(String, String, String)> {
    let mut rows = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((left, value)) = trimmed.split_once('=') else {
            continue;
        };
        let value = value
            .trim()
            .trim_matches('\'')
            .trim_matches('"')
            .to_string();
        let left = left.trim();
        let Some((scope, key)) = left.rsplit_once('.') else {
            continue;
        };
        rows.push((scope.to_string(), key.to_string(), value));
    }
    rows
}

fn parse_poetry_repositories_list(stdout: &str) -> Option<String> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("cache-dir") {
            continue;
        }
        if let Some((_, url)) = trimmed.split_once('=') {
            let url = url.trim().trim_matches('"');
            if url.starts_with("http") {
                return Some(url.to_string());
            }
        }
    }
    None
}

fn read_poetry_pyproject_source(path: &Path) -> Option<(String, String)> {
    let content = std::fs::read_to_string(path).ok()?;
    let parsed: toml::Value = toml::from_str(&content).ok()?;
    let sources = parsed
        .get("tool")?
        .get("poetry")?
        .get("source")?
        .as_array()?;
    for entry in sources {
        if let Some(url) = entry.get("url").and_then(|v| v.as_str()) {
            if !url.is_empty() {
                return Some((path.display().to_string(), url.to_string()));
            }
        }
    }
    None
}

pub fn effective_pypi_url(project_dir: Option<&Path>) -> Option<String> {
    collect_pypi_layers(project_dir)
        .into_iter()
        .find(|l| {
            l.source.contains("INDEX")
                || l.source.contains("index-url")
                || l.source == "UV_DEFAULT_INDEX"
        })
        .and_then(|l| l.value)
        .filter(|v| !v.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_pip_version_path_windows() {
        let s = "pip 24.0 from C:\\Python312\\Lib\\site-packages\\pip (python 3.12)";
        assert_eq!(
            parse_pip_version_path(s).as_deref(),
            Some("C:\\Python312\\Lib\\site-packages\\pip")
        );
    }

    #[test]
    fn parse_pip_version_path_unix_style() {
        let s = "pip 23.2.1 from /usr/lib/python3/pip (python 3.11)";
        assert_eq!(
            parse_pip_version_path(s).as_deref(),
            Some("/usr/lib/python3/pip")
        );
    }

    #[test]
    fn pip_paths_consistent_same_install() {
        let py = r"C:\Users\Administrator\AppData\Local\Programs\Python\Python312\python.exe";
        let pip_exe =
            r"C:\Users\Administrator\AppData\Local\Programs\Python\Python312\Scripts\pip.exe";
        let pip_module =
            r"C:\Users\Administrator\AppData\Local\Programs\Python\Python312\Lib\site-packages\pip";
        assert!(pip_exe_belongs_to_install(pip_exe, py));
        assert!(pip_module_belongs_to_install(pip_module, py));
        assert!(pip_paths_consistent(
            &Some(pip_exe.into()),
            &Some(pip_module.into()),
            Some(py),
        ));
    }

    #[test]
    fn pip_paths_consistent_different_install() {
        let py = r"C:\Python312\python.exe";
        let pip_exe = r"C:\Python311\Scripts\pip.exe";
        let pip_module = r"C:\Python312\Lib\site-packages\pip";
        assert!(!pip_exe_belongs_to_install(pip_exe, py));
        assert!(!pip_paths_consistent(
            &Some(pip_exe.into()),
            &Some(pip_module.into()),
            Some(py),
        ));
    }

    #[test]
    fn pip_paths_consistent_no_pip_in_path() {
        let py = r"C:\Python312\python.exe";
        let pip_module = r"C:\Python312\Lib\site-packages\pip";
        assert!(pip_paths_consistent(
            &None,
            &Some(pip_module.into()),
            Some(py)
        ));
    }

    #[test]
    fn pip_module_under_site_prefix() {
        let site = PathBuf::from(r"C:\Python312\Lib\site-packages");
        let module = PathBuf::from(r"C:\Python312\Lib\site-packages\pip\__init__.py");
        assert!(pip_module_under_site(&module, &site));
    }

    #[test]
    fn pip_module_roaming_user_site() {
        let site =
            PathBuf::from(r"C:\Users\Administrator\AppData\Roaming\Python\Python312\site-packages");
        let module = PathBuf::from(
            r"C:\Users\Administrator\AppData\Roaming\Python\Python312\site-packages\pip",
        );
        assert!(pip_module_under_site(&module, &site));
    }

    #[test]
    fn parse_uv_toml_index_top_level() {
        let content = r#"
index-url = "https://pypi.tuna.tsinghua.edu.cn/simple"
"#;
        assert_eq!(
            parse_uv_toml_index(content).as_deref(),
            Some("https://pypi.tuna.tsinghua.edu.cn/simple")
        );
    }

    #[test]
    fn parse_uv_toml_index_default_index() {
        let content = r#"default-index = "https://pypi.org/simple""#;
        assert_eq!(
            parse_uv_toml_index(content).as_deref(),
            Some("https://pypi.org/simple")
        );
    }

    #[test]
    fn parse_uv_toml_index_pip_section() {
        let content = r#"
[pip]
index-url = "https://mirrors.aliyun.com/pypi/simple/"
"#;
        assert_eq!(
            parse_uv_toml_index(content).as_deref(),
            Some("https://mirrors.aliyun.com/pypi/simple/")
        );
    }

    #[test]
    fn paths_match_python_normalizes() {
        assert!(paths_match_python(
            r"C:\Python312\python.exe",
            r"c:/Python312/python.exe"
        ));
        assert!(!paths_match_python(
            r"C:\Python312\python.exe",
            r"C:\Python311\python.exe"
        ));
    }

    #[test]
    fn resolve_effective_falls_back_without_config() {
        let installs = vec![PythonInstallDto {
            path: r"C:\Python312\python.exe".into(),
            version: Some("Python 3.12".into()),
            is_store_alias: false,
            is_preferred: false,
        }];
        let (effective, path_default, preferred, warnings) =
            resolve_python_with_preference(&installs, None);
        assert_eq!(effective.as_deref(), Some(r"C:\Python312\python.exe"));
        assert_eq!(path_default.as_deref(), Some(r"C:\Python312\python.exe"));
        assert!(preferred.is_none());
        assert!(warnings.is_empty());
    }
}
