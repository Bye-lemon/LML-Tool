//! Python dependency operations are bound to an explicit interpreter and immutable preview.
use crate::toolchain::workbench::{inventory, now_ms, redact, token};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyRequest {
    pub project: String,
    pub python: String,
    pub action: String,
    pub packages: String,
    pub requirements: String,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct PythonPackage {
    pub name: String,
    pub version: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyScan {
    pub executable: String,
    pub prefix: String,
    pub base_prefix: String,
    pub is_venv: bool,
    pub packages: Vec<PythonPackage>,
    pub check_output: String,
    pub check_exit_code: Option<i32>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyPlan {
    pub token: String,
    pub project: String,
    pub python: String,
    pub command: Vec<String>,
    pub impact: String,
    pub dry_run: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyOperation {
    pub id: String,
    pub project: String,
    pub action: String,
    pub status: String,
    pub output: String,
    pub exit_code: Option<i32>,
    pub started_at_ms: u64,
}
struct Plan {
    public: DependencyPlan,
    request: DependencyRequest,
    program: PathBuf,
    args: Vec<String>,
    fingerprint: Vec<Vec<u8>>,
    created: Instant,
}
struct Operation {
    public: DependencyOperation,
    cancel: Arc<AtomicBool>,
}
#[derive(Default)]
struct State {
    plans: HashMap<String, Plan>,
    operations: Vec<Operation>,
}
fn state() -> &'static Mutex<State> {
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    STATE.get_or_init(|| {
        let operations = std::fs::read(history_path())
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Vec<DependencyOperation>>(&bytes).ok())
            .unwrap_or_default()
            .into_iter()
            .map(|mut public| {
                if public.status == "running" {
                    public.status = "interrupted".into();
                    public
                        .output
                        .push_str("\n上次应用退出时任务未结束，实际环境需重新检查。");
                }
                Operation {
                    public,
                    cancel: Arc::new(AtomicBool::new(false)),
                }
            })
            .collect();
        Mutex::new(State {
            plans: HashMap::new(),
            operations,
        })
    })
}
fn history_path() -> PathBuf {
    crate::paths::config_dir().join("project-dependency-history.json")
}
fn persist(state: &State) -> Result<(), String> {
    let public: Vec<_> = state
        .operations
        .iter()
        .map(|op| {
            let mut public = op.public.clone();
            public.output = redact(&public.output);
            public
        })
        .collect();
    let bytes = serde_json::to_vec_pretty(&public).map_err(|e| e.to_string())?;
    crate::toolchain::workbench::sources::atomic_write(&history_path(), &bytes)
}

fn paths(request: &DependencyRequest) -> Result<(PathBuf, PathBuf), String> {
    let project = PathBuf::from(&request.project);
    let python = PathBuf::from(&request.python);
    if !project.is_absolute() || !python.is_absolute() {
        return Err("项目和解释器必须使用绝对路径".into());
    }
    let project = project.canonicalize().map_err(|e| e.to_string())?;
    let python = python.canonicalize().map_err(|e| e.to_string())?;
    if !project.is_dir() || !python.is_file() {
        return Err("请选择有效项目目录和 Python 可执行文件".into());
    }
    if !python
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("python.exe"))
    {
        return Err("解释器必须为 python.exe".into());
    }
    Ok((project, python))
}
fn run(
    project: &std::path::Path,
    program: &std::path::Path,
    args: &[String],
    cancel: Option<&AtomicBool>,
) -> Result<std::process::Output, String> {
    run_with_observer(project, program, args, cancel, None)
}
fn run_with_observer(
    project: &std::path::Path,
    program: &std::path::Path,
    args: &[String],
    cancel: Option<&AtomicBool>,
    observer: Option<crate::process::OutputObserver>,
) -> Result<std::process::Output, String> {
    let mut command = crate::process::hidden_command(program);
    // pip supports environment equivalents for mutation flags; only connection settings survive.
    for (key, _) in std::env::vars_os() {
        let upper = key.to_string_lossy().to_ascii_uppercase();
        if upper.starts_with("PIP_")
            && ![
                "PIP_INDEX_URL",
                "PIP_EXTRA_INDEX_URL",
                "PIP_TRUSTED_HOST",
                "PIP_CERT",
                "PIP_CLIENT_CERT",
                "PIP_PROXY",
            ]
            .contains(&upper.as_str())
        {
            command.env_remove(key);
        }
    }
    command
        .args(args)
        .current_dir(project)
        .env("PIP_NO_INPUT", "1")
        .env("PIP_DISABLE_PIP_VERSION_CHECK", "1")
        .env("PIP_CONFIG_FILE", "NUL")
        .env_remove("PIP_TARGET")
        .env_remove("PIP_PREFIX")
        .env_remove("PIP_ROOT")
        .env_remove("PIP_USER")
        .env("UV_NO_PROGRESS", "1");
    if args.first().is_some_and(|s| s == "sync") {
        command
            .env("UV_PROJECT_ENVIRONMENT", project.join(".venv"))
            .env_remove("UV_WORKING_DIR")
            .env_remove("UV_PROJECT")
            .env_remove("UV_PYTHON")
            .env_remove("VIRTUAL_ENV");
    }
    crate::process::run_observed(
        &mut command,
        Duration::from_secs(
            if args.iter().any(|arg| arg == "install" || arg == "sync") {
                900
            } else {
                60
            },
        ),
        cancel,
        observer,
    )
}
#[derive(Default)]
struct LiveOutput {
    pending: [Vec<u8>; 2],
    dropping: [bool; 2],
    output: String,
    last_persist: Option<Instant>,
}
impl LiveOutput {
    // Publish only complete lines: credentials and UTF-8 may straddle pipe chunks.
    fn push(&mut self, chunk: &[u8], stderr: bool) -> bool {
        let stream = usize::from(stderr);
        let mut changed = false;
        for byte in chunk {
            if *byte == b'\n' {
                if self.output.len() < 64 * 1024 {
                    if self.dropping[stream] {
                        self.output.push_str("[超长输出行已隐藏]\n");
                    } else {
                        self.output
                            .push_str(&redact(&String::from_utf8_lossy(&self.pending[stream])));
                        self.output.push('\n');
                    }
                    changed = true;
                }
                self.pending[stream].clear();
                self.dropping[stream] = false;
            } else if !self.dropping[stream] {
                if self.pending[stream].len() >= 8192 {
                    self.pending[stream].clear();
                    self.dropping[stream] = true;
                } else {
                    self.pending[stream].push(*byte);
                }
            }
        }
        changed
    }
}
fn strings(args: &[&str]) -> Vec<String> {
    args.iter().map(|s| s.to_string()).collect()
}
fn output_text(output: &std::process::Output) -> String {
    let output = redact(&format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    ));
    let mut bounded: String = output.chars().take(64 * 1024).collect();
    if bounded.len() < output.len() {
        bounded.push_str("\n[输出超过显示上限，已截断]");
    }
    bounded
}
fn inspect(request: &DependencyRequest) -> Result<DependencyScan, String> {
    let (project, python) = paths(request)?;
    let identity = run(&project, &python, &strings(&["-I", "-c", "import sys,json; print(json.dumps(dict(executable=sys.executable,prefix=sys.prefix,basePrefix=sys.base_prefix,isVenv=sys.prefix!=sys.base_prefix,packages=[],checkOutput='',checkExitCode=None)))"]), None)?;
    if !identity.status.success() {
        return Err(output_text(&identity));
    }
    let mut scan: DependencyScan =
        serde_json::from_slice(&identity.stdout).map_err(|e| format!("解释器信息无效: {e}"))?;
    let packages = run(
        &project,
        &python,
        &strings(&["-I", "-m", "pip", "list", "--format=json"]),
        None,
    )?;
    if !packages.status.success() {
        return Err(output_text(&packages));
    }
    scan.packages =
        serde_json::from_slice(&packages.stdout).map_err(|e| format!("pip JSON 无效: {e}"))?;
    let check = run(
        &project,
        &python,
        &strings(&["-I", "-m", "pip", "check"]),
        None,
    )?;
    scan.check_exit_code = check.status.code();
    scan.check_output = output_text(&check);
    Ok(scan)
}
fn package_args(value: &str) -> Result<Vec<String>, String> {
    let args: Vec<_> = value.split_whitespace().map(str::to_owned).collect();
    if args.is_empty()
        || args.len() > 100
        || args.iter().any(|s| {
            s.len() > 200
                || !s.as_bytes()[0].is_ascii_alphanumeric()
                || !s
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._-[]<>=!~,+".contains(c))
        })
    {
        return Err(
            "包规格仅支持包名、extras 和版本约束；用空格分隔，不支持 URL、路径或命令选项".into(),
        );
    }
    Ok(args)
}
fn validate_requirements(content: &str) -> Result<(), String> {
    for line in content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
    {
        let specs = package_args(line)?;
        if specs.len() != 1 {
            return Err(
                "requirements 首版仅支持每行一个包规格，不支持嵌套文件、URL、选项或环境标记".into(),
            );
        }
    }
    Ok(())
}
fn validate_sync_scope(project: &std::path::Path) -> Result<(), String> {
    // Workspace discovery can choose another root even with an explicit project directory.
    for directory in project.ancestors() {
        let manifest = directory.join("pyproject.toml");
        if !manifest.is_file() {
            continue;
        }
        let content = std::fs::read_to_string(&manifest).map_err(|e| e.to_string())?;
        let parsed: toml::Value =
            toml::from_str(&content).map_err(|e| format!("无法检查同步范围：{e}"))?;
        if parsed
            .get("tool")
            .and_then(|v| v.get("uv"))
            .and_then(|v| v.get("workspace"))
            .is_some()
        {
            return Err(
                "首版 uv sync 仅支持独立项目，不支持 uv workspace；请使用独立项目 .venv".into(),
            );
        }
    }
    Ok(())
}
fn fingerprint(request: &DependencyRequest) -> Result<Vec<Vec<u8>>, String> {
    let (project, python) = paths(request)?;
    let mut result = vec![
        project.to_string_lossy().as_bytes().to_vec(),
        python.to_string_lossy().as_bytes().to_vec(),
    ];
    for path in [
        project.join("pyproject.toml"),
        project.join("uv.lock"),
        project.join(".python-version"),
        project.join(".venv/pyvenv.cfg"),
        python.clone(),
        python
            .parent()
            .and_then(|p| p.parent())
            .ok_or("解释器路径无效")?
            .join("pyvenv.cfg"),
    ] {
        result.push(if path.exists() {
            Sha256::digest(std::fs::read(path).map_err(|e| e.to_string())?).to_vec()
        } else {
            Vec::new()
        });
    }
    let environment = run(&project, &python, &strings(&["-I", "-c", "import sys,json,importlib.metadata as m; print(json.dumps([sys.executable,sys.prefix,sys.base_prefix,sorted((d.metadata.get('Name','').lower(),d.version,str(d.locate_file(''))) for d in m.distributions())],sort_keys=True))"]), None)?;
    if !environment.status.success() {
        return Err(format!(
            "无法验证实际环境状态：{}",
            output_text(&environment)
        ));
    }
    result.push(environment.stdout);
    if request.action == "sync" {
        validate_sync_scope(&project)?;
        let uv = inventory::resolve("uv")?;
        result.push(uv.to_string_lossy().as_bytes().to_vec());
        result.push(Sha256::digest(std::fs::read(uv).map_err(|e| e.to_string())?).to_vec());
    }
    if request.action == "requirements" {
        result.push(std::fs::read(&request.requirements).map_err(|e| e.to_string())?);
    }
    Ok(result)
}
fn preview(request: DependencyRequest) -> Result<DependencyPlan, String> {
    let (project, python) = paths(&request)?;
    let identity = run(
        &project,
        &python,
        &strings(&[
            "-I",
            "-c",
            "import sys; print(int(sys.prefix != sys.base_prefix))",
        ]),
        None,
    )?;
    if !identity.status.success() || String::from_utf8_lossy(&identity.stdout).trim() != "1" {
        return Err("首版仅允许修改虚拟环境，请选择 venv 的 Scripts/python.exe".into());
    }
    let (program, args, dry_args) = if request.action == "sync" {
        validate_sync_scope(&project)?;
        if !project.join("pyproject.toml").is_file() || !project.join("uv.lock").is_file() {
            return Err("uv sync 需要所选项目中的 pyproject.toml 和已有 uv.lock".into());
        }
        let expected = project
            .join(".venv/Scripts/python.exe")
            .canonicalize()
            .map_err(|_| "uv sync 仅支持已有项目 .venv，请先选择其中的解释器")?;
        if python != expected {
            return Err("uv sync 的解释器必须属于项目 .venv".into());
        }
        let program = inventory::resolve("uv")?;
        let mut args = strings(&[
            "sync",
            "--locked",
            "--no-python-downloads",
            "--no-config",
            "--project",
        ]);
        args.push(project.to_string_lossy().into_owned());
        let mut dry = args.clone();
        dry.push("--dry-run".into());
        (program, args, dry)
    } else {
        let mut args = strings(&["-I", "-m", "pip", "install", "--no-input"]);
        match request.action.as_str() {
            "install" => args.extend(package_args(&request.packages)?),
            "requirements" => {
                let path = PathBuf::from(&request.requirements);
                if !path.is_absolute() || !path.is_file() {
                    return Err("请选择 requirements 文件的绝对路径".into());
                }
                let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
                validate_requirements(&content)?;
                args.extend(["-r".into(), path.to_string_lossy().into_owned()]);
            }
            _ => return Err("不支持的依赖操作".into()),
        }
        let mut dry = args.clone();
        dry.push("--dry-run".into());
        (python.clone(), args, dry)
    };
    let before = fingerprint(&request)?;
    let output = run(&project, &program, &dry_args, None)?;
    if !output.status.success() {
        return Err(format!(
            "Dry run 失败（退出码 {:?}）：{}",
            output.status.code(),
            output_text(&output)
        ));
    }
    if before != fingerprint(&request)? {
        return Err("预览期间项目文件发生变化，请重新预览".into());
    }
    let public = DependencyPlan { token: token(), project: project.to_string_lossy().into_owned(), python: python.to_string_lossy().into_owned(), command: std::iter::once(program.to_string_lossy().into_owned()).chain(args.clone()).collect(), impact: if request.action == "sync" { "同步项目 .venv；将移除锁文件未声明的包，安装/替换锁定依赖。取消不回滚已发生的变更。" } else { "将安装或替换所选虚拟环境中的依赖；依赖解析与构建可能访问网络并运行构建后端。取消不回滚已发生的变更。" }.into(), dry_run: output_text(&output) };
    let mut state = state().lock().map_err(|e| e.to_string())?;
    state
        .plans
        .retain(|_, p| p.created.elapsed() < Duration::from_secs(300));
    state.plans.insert(
        public.token.clone(),
        Plan {
            public: public.clone(),
            request,
            program,
            args,
            fingerprint: before,
            created: Instant::now(),
        },
    );
    Ok(public)
}
#[tauri::command]
pub async fn scan_project_dependencies(
    request: DependencyRequest,
) -> Result<DependencyScan, String> {
    crate::blocking::run(move || inspect(&request)).await?
}
#[tauri::command]
pub async fn preview_project_dependencies(
    request: DependencyRequest,
) -> Result<DependencyPlan, String> {
    crate::blocking::run(move || preview(request)).await?
}
#[tauri::command]
pub fn start_project_dependencies(token: String) -> Result<DependencyOperation, String> {
    let mut state = state().lock().map_err(|e| e.to_string())?;
    if state
        .operations
        .iter()
        .any(|o| o.public.status == "running")
    {
        return Err("已有依赖任务运行中".into());
    }
    let plan = state.plans.remove(&token).ok_or("预览已过期，请重新预览")?;
    if plan.created.elapsed() > Duration::from_secs(300) {
        return Err("预览已过期，请重新预览".into());
    }
    let public = DependencyOperation {
        id: token,
        project: plan.public.project.clone(),
        action: plan.request.action.clone(),
        status: "running".into(),
        output: String::new(),
        exit_code: None,
        started_at_ms: now_ms(),
    };
    let cancel = Arc::new(AtomicBool::new(false));
    if state.operations.len() >= 50 {
        state.operations.remove(0);
    }
    state.operations.push(Operation {
        public: public.clone(),
        cancel: cancel.clone(),
    });
    if let Err(error) = persist(&state) {
        state.operations.pop();
        return Err(format!("无法保存操作记录，未开始执行：{error}"));
    }
    let id = public.id.clone();
    std::thread::spawn(move || {
        let live = Arc::new(Mutex::new(LiveOutput::default()));
        let live_callback = live.clone();
        let observed_id = id.clone();
        let observer: crate::process::OutputObserver = Arc::new(move |bytes, stderr| {
            if let Ok(mut live) = live_callback.lock() {
                if live.push(bytes, stderr) {
                    if let Ok(mut state) = self::state().lock() {
                        if let Some(op) = state
                            .operations
                            .iter_mut()
                            .find(|o| o.public.id == observed_id)
                        {
                            op.public.output = live.output.clone();
                        }
                        if live
                            .last_persist
                            .is_none_or(|last| last.elapsed() >= Duration::from_secs(1))
                        {
                            let _ = persist(&state);
                            live.last_persist = Some(Instant::now());
                        }
                    }
                }
            }
        });
        let result = fingerprint(&plan.request).and_then(|current| {
            if current != plan.fingerprint {
                return Err("实际环境或项目已变化，未执行修改，请重新预览".into());
            }
            run_with_observer(
                &PathBuf::from(&plan.public.project),
                &plan.program,
                &plan.args,
                Some(&cancel),
                Some(observer),
            )
        });
        let check = run(
            &PathBuf::from(&plan.public.project),
            &PathBuf::from(&plan.public.python),
            &strings(&["-I", "-m", "pip", "check"]),
            None,
        );
        if let Ok(mut state) = self::state().lock() {
            if let Some(op) = state.operations.iter_mut().find(|o| o.public.id == id) {
                match result {
                    Ok(output) => {
                        op.public.status = if output.status.success() {
                            "succeeded"
                        } else {
                            "failed"
                        }
                        .into();
                        op.public.exit_code = output.status.code();
                        op.public.output = output_text(&output);
                    }
                    Err(error) => {
                        op.public.status = if cancel.load(Ordering::Acquire) {
                            "cancelled"
                        } else {
                            "failed"
                        }
                        .into();
                        op.public.output.push_str(&format!("\n{}", redact(&error)));
                    }
                }
                match check {
                    Ok(output) => op.public.output.push_str(&format!(
                        "\n执行后 pip check（退出码 {:?}）：\n{}",
                        output.status.code(),
                        output_text(&output)
                    )),
                    Err(error) => op
                        .public
                        .output
                        .push_str(&format!("\n执行后依赖检查失败：{}", redact(&error))),
                }
            }
            if let Err(error) = persist(&state) {
                if let Some(op) = state.operations.iter_mut().find(|o| o.public.id == id) {
                    op.public
                        .output
                        .push_str(&format!("\n操作记录保存失败：{}", redact(&error)));
                }
            }
        }
    });
    Ok(public)
}
#[tauri::command]
pub fn list_project_dependency_operations() -> Result<Vec<DependencyOperation>, String> {
    Ok(state()
        .lock()
        .map_err(|e| e.to_string())?
        .operations
        .iter()
        .rev()
        .map(|o| o.public.clone())
        .collect())
}
#[tauri::command]
pub fn cancel_project_dependency_operation(id: String) -> Result<(), String> {
    let state = state().lock().map_err(|e| e.to_string())?;
    let op = state
        .operations
        .iter()
        .find(|o| o.public.id == id)
        .ok_or("任务不存在")?;
    if op.public.status == "running" {
        op.cancel.store(true, Ordering::Release);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streaming_output_does_not_publish_partial_secrets() {
        let mut live = LiveOutput::default();
        assert!(!live.push(b"https://user:sec", false));
        assert!(live.output.is_empty());
        assert!(live.push(b"ret@example.com/simple?token=hidden\n", false));
        assert!(!live.output.contains("secret"));
        assert!(!live.output.contains("hidden"));
        assert!(!live.push(b"Authoriz", true));
        assert!(live.push(b"ation: Bearer confidential\n", true));
        assert!(!live.output.contains("confidential"));
        live.push(b"installed package\n", false);
        assert!(live.output.contains("installed package"));
    }
    #[test]
    fn package_specs_cannot_inject_options_or_sources() {
        for value in [
            "--target=C:/x",
            "https://host/pkg.whl",
            ".",
            "x;whoami",
            "-r requirements.txt",
            "pkg @ https://host/",
        ] {
            assert!(package_args(value).is_err(), "{value}");
        }
        assert_eq!(
            package_args("requests>=2 numpy[extra]==1.2").unwrap().len(),
            2
        );
    }
    #[test]
    fn relative_interpreter_is_rejected() {
        let request = DependencyRequest {
            project: ".".into(),
            python: "python.exe".into(),
            action: "install".into(),
            packages: "pkg".into(),
            requirements: String::new(),
        };
        assert!(paths(&request).is_err());
    }
    #[test]
    fn requirements_cannot_change_scope_or_include_untracked_inputs() {
        for value in [
            "-r other.txt",
            "--target C:/system",
            "-e .",
            "pkg @ https://host/pkg.whl",
            "pkg; python_version > '3'",
        ] {
            assert!(validate_requirements(value).is_err(), "{value}");
        }
        assert!(validate_requirements("# dependencies\nrequests>=2\nnumpy==1.2\n").is_ok());
    }
}
