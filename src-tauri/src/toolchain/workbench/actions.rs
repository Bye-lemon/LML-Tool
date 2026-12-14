use super::dto::*;
use super::inventory::{base_dir, probe, resolve, spec};
use super::{now_ms, redact, token};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::{Duration, Instant};

const PLAN_TTL: Duration = Duration::from_secs(300);
const MAX_LOG_BYTES: usize = 128 * 1024;

#[derive(Clone)]
struct PendingPlan {
    public: WorkbenchPlan,
    created: Instant,
    fingerprint: String,
}
struct Operation {
    public: WorkbenchOperation,
    cancelled: Arc<AtomicBool>,
    output: Vec<u8>,
    truncated: bool,
}
#[derive(Default)]
struct State {
    plans: HashMap<String, PendingPlan>,
    operations: VecDeque<Operation>,
}
fn state() -> &'static Mutex<State> {
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(State::default()))
}

fn numeric_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 64
        && version.as_bytes()[0].is_ascii_digit()
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-+".contains(c))
}
fn rust_version(version: &str) -> bool {
    (version.len() <= 80
        && version.as_bytes().first().is_some_and(u8::is_ascii_digit)
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c)))
        || ["stable", "beta", "nightly"].iter().any(|channel| {
            version == *channel
                || version
                    .strip_prefix(&format!("{channel}-"))
                    .is_some_and(|tail| {
                        !tail.is_empty()
                            && tail.len() <= 70
                            && tail
                                .chars()
                                .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
                    })
        })
}

/// Every argument is built from a bounded catalogue; no command strings or custom scripts.
pub fn command_for(
    request: &WorkbenchActionRequest,
) -> Result<(String, Vec<String>, Vec<String>), String> {
    let tool = spec(&request.tool)?;
    let version = request.version.trim();
    let operation = request.operation.as_str();
    if !["install", "upgrade", "use", "uninstall"].contains(&operation) {
        return Err("不支持的操作".into());
    }
    if !["user", "machine"].contains(&request.scope.as_str()) {
        return Err("请选择用户或计算机作用域".into());
    }
    let mut impact = Vec::new();
    let (program, args): (&str, Vec<String>) = match request.provider.as_str() {
        "winget" => {
            let id = tool
                .winget
                .ok_or("该工具不通过 WinGet 独立管理；请使用对应运行时管理器")?;
            if operation == "use" {
                return Err("WinGet 不负责多版本切换".into());
            }
            if !numeric_version(version) {
                return Err(
                    "请填写明确的目标版本（数字开头，仅允许字母、数字、点、短横线和加号）".into(),
                );
            }
            let mut args = vec![
                operation.into(),
                "--id".into(),
                id.into(),
                "--exact".into(),
                "--source".into(),
                "winget".into(),
                "--scope".into(),
                request.scope.clone(),
                "--disable-interactivity".into(),
                "--accept-source-agreements".into(),
            ];
            args.extend(["--version".into(), version.into()]);
            if operation != "uninstall" {
                args.push("--accept-package-agreements".into());
            }
            impact.push(format!(
                "WinGet 包 {id}，{}作用域；安装位置由该包的安装器决定。",
                if request.scope == "machine" {
                    "计算机（可能请求管理员权限）"
                } else {
                    "当前用户"
                }
            ));
            if operation != "uninstall" {
                impact.push("将按命令接受所选包及软件源协议；如需先阅读协议，可在目标版本列表中查看包信息。".into());
            }
            ("winget", args)
        }
        "nvm" if request.tool == "node" => {
            if !numeric_version(version) {
                return Err("请填写完整 Node 目标版本".into());
            }
            let verb = match operation {
                "install" => "install",
                "use" => "use",
                "uninstall" => "uninstall",
                _ => return Err("nvm 升级请安装明确的新版本".into()),
            };
            impact.push("管理 nvm-windows 的安装目录；切换会更新共享 Node 符号链接，可能需要管理员权限并影响其他终端。".into());
            ("nvm", vec![verb.into(), version.into()])
        }
        "uv" if request.tool == "python" => {
            if !numeric_version(version) {
                return Err("请填写 Python 目标版本".into());
            }
            let args = match operation {
                "install" => vec!["python".into(), "install".into(), version.into()],
                "use" => vec![
                    "python".into(),
                    "install".into(),
                    version.into(),
                    "--default".into(),
                ],
                "uninstall" => vec!["python".into(), "uninstall".into(), version.into()],
                _ => {
                    return Err(
                        "Python 升级请安装明确的新版本；保留旧版本供现有虚拟环境使用".into(),
                    )
                }
            };
            impact.push("仅由 uv 管理 Python；已有系统 Python 不会迁移到 uv。移除版本可能使依赖它的虚拟环境不可用。".into());
            if operation == "use" {
                impact.push("使用 uv 的 --default 建立默认可执行入口（实验性）；不会重排 Windows PATH，也不保证覆盖其他 Python。".into());
            }
            ("uv", args)
        }
        "rustup" if request.tool == "rustc" => {
            if !rust_version(version) {
                return Err("请填写 Rust 版本或 stable / beta / nightly 工具链名称".into());
            }
            let args = match operation {
                "install" | "upgrade" => vec![
                    "toolchain".into(),
                    "install".into(),
                    version.into(),
                    "--no-self-update".into(),
                ],
                "use" => vec!["default".into(), version.into()],
                "uninstall" => vec!["toolchain".into(), "uninstall".into(), version.into()],
                _ => return Err("不支持的 Rust 操作".into()),
            };
            impact.push("管理 rustup 工具链；默认工具链仍可被项目 rust-toolchain.toml、目录 override 或 RUSTUP_TOOLCHAIN 覆盖。此操作不安装 Visual Studio 链接工具。".into());
            ("rustup", args)
        }
        _ => return Err("工具与管理器组合不受支持".into()),
    };
    if request.provider != "winget" && request.scope != "user" {
        return Err("该管理器使用自身的用户配置目录；nvm 符号链接的跨终端影响见预览".into());
    }
    impact.push(if operation == "uninstall" { "将移除所选包或版本；不承诺恢复依赖它的项目。执行前请核对下方管理器记录。" } else { "安装器可能修改 PATH、快捷方式或配置。执行后会复查版本；停止操作不等于撤销已发生的变更。" }.into());
    Ok((program.into(), args, impact))
}

fn fingerprint(program: &Path) -> Result<String, String> {
    let metadata = std::fs::metadata(program).map_err(|e| e.to_string())?;
    let environment: Vec<_> = [
        "PATH",
        "FNM_DIR",
        "NVM_HOME",
        "NVM_SYMLINK",
        "RUSTUP_HOME",
        "CARGO_HOME",
        "UV_PYTHON_INSTALL_DIR",
        "APPDATA",
        "LOCALAPPDATA",
    ]
    .iter()
    .map(|key| (*key, std::env::var(key).ok()))
    .collect();
    Ok(format!(
        "{}|{}|{:?}|{:?}",
        program.display(),
        metadata.len(),
        metadata.modified(),
        environment
    ))
}

fn installed_evidence(request: &WorkbenchActionRequest, program: &Path) -> Result<String, String> {
    let args: Vec<&str> = match request.provider.as_str() {
        "winget" => vec![
            "list",
            "--id",
            spec(&request.tool)?.winget.ok_or("无包 ID")?,
            "--exact",
            "--source",
            "winget",
            "--scope",
            &request.scope,
            "--disable-interactivity",
            "--accept-source-agreements",
        ],
        "nvm" => vec!["list"],
        "uv" => vec!["python", "list", "--only-installed"],
        "rustup" => vec!["toolchain", "list"],
        _ => return Err("不支持的管理器".into()),
    };
    if request.provider == "winget" {
        let check =
            super::installation::check_with_program(&request.tool, &request.scope, program)?;
        if check.status == "unparsed" {
            return Err("WinGet 返回了无法识别的安装记录，请检查核验输出后重试".into());
        }
        if matches!(request.operation.as_str(), "upgrade" | "uninstall")
            && check.status != "verified"
        {
            return Err("所选作用域内没有匹配的 WinGet 安装记录，不执行更新或卸载".into());
        }
        if request.operation == "uninstall"
            && !check
                .versions
                .iter()
                .any(|version| version == request.version.trim())
        {
            return Err(
                "所选版本不在 WinGet 已安装版本列中，请重新核验；可更新版本不能作为卸载依据".into(),
            );
        }
        return Ok(check.evidence);
    }
    probe(program, &args, &base_dir())
}

pub fn preview(request: WorkbenchActionRequest) -> Result<WorkbenchPlan, String> {
    let (program_id, args, impact) = command_for(&request)?;
    let program = resolve(&program_id)?;
    let evidence = installed_evidence(&request, &program)?;
    if matches!(request.operation.as_str(), "use" | "uninstall")
        && !contains_version(&evidence, request.version.trim())
    {
        return Err("管理器没有返回所选版本的安装记录，请先安装或重新检查目标版本".into());
    }
    if request.operation == "uninstall"
        && request.provider == "rustup"
        && evidence.lines().any(|line| {
            contains_version(line, request.version.trim())
                && (line.contains("(default)") || line.contains("(active"))
        })
    {
        return Err("所选 Rust 工具链为默认或当前活动工具链，请先切换到其他已安装工具链".into());
    }
    let fingerprint = fingerprint(&program)?;
    let plan = WorkbenchPlan {
        token: token(),
        request,
        program: program.display().to_string(),
        args,
        directory: base_dir().display().to_string(),
        impact,
        evidence,
        expires_at_ms: now_ms() + PLAN_TTL.as_millis() as u64,
    };
    let mut state = state().lock().map_err(|_| "操作状态不可用")?;
    state
        .plans
        .retain(|_, value| value.created.elapsed() < PLAN_TTL);
    if state.plans.len() >= 32 {
        return Err("未执行的预览过多，请稍后重试".into());
    }
    state.plans.insert(
        plan.token.clone(),
        PendingPlan {
            public: plan.clone(),
            created: Instant::now(),
            fingerprint,
        },
    );
    Ok(plan)
}

pub fn contains_version(output: &str, version: &str) -> bool {
    output
        .split(|c: char| !(c.is_ascii_alphanumeric() || ".-_+".contains(c)))
        .any(|part| {
            let part = part.strip_prefix('v').unwrap_or(part);
            let part = part
                .strip_prefix("go")
                .filter(|tail| tail.as_bytes().first().is_some_and(u8::is_ascii_digit))
                .unwrap_or(part);
            part == version
                || part
                    .strip_prefix(version)
                    .is_some_and(|tail| tail.starts_with('-'))
                || part.strip_prefix("cpython-").is_some_and(|tail| {
                    tail == version
                        || tail
                            .strip_prefix(version)
                            .is_some_and(|suffix| suffix.starts_with('-'))
                })
        })
}

pub fn versions(tool: String, provider: String) -> Result<String, String> {
    let request = WorkbenchActionRequest {
        tool: tool.clone(),
        provider: provider.clone(),
        operation: "install".into(),
        version: "1.0.0".into(),
        scope: "user".into(),
    };
    command_for(&request)?;
    let program = resolve(&provider)?;
    let args: Vec<&str> = match provider.as_str() {
        "winget" => vec!["show", "--id", spec(&tool)?.winget.ok_or("无包 ID")?, "--exact", "--versions", "--source", "winget", "--disable-interactivity", "--accept-source-agreements"],
        "nvm" => vec!["list", "available"],
        "uv" => vec!["python", "list"],
        "rustup" => return Ok("支持 stable、beta、nightly，或完整版本号及已安装工具链名称。渠道版本会在执行时解析；精确复现请使用完整版本号。".into()),
        _ => return Err("无可用版本查询".into()),
    };
    let result = crate::process::run(
        Command::new(program).args(args).current_dir(base_dir()),
        Duration::from_secs(45),
    )?;
    let stdout = String::from_utf8_lossy(&result.stdout).trim().to_string();
    if !result.status.success() {
        // nvm 这类管理器把失败原因写在 stdout、stderr 留空，两路都要看。
        let stderr = String::from_utf8_lossy(&result.stderr).trim().to_string();
        let detail = redact(if stderr.is_empty() { &stdout } else { &stderr });
        let detail: String = detail.chars().take(4000).collect();
        let detail = if detail.trim().is_empty() {
            "命令没有输出可读的原因".to_string()
        } else {
            detail
        };
        let code = result
            .status
            .code()
            .map(|code| code.to_string())
            .unwrap_or_else(|| "未知".into());
        return Err(format!(
            "{provider} 查询可用版本失败（退出码 {code}）：{detail}"
        ));
    }
    Ok(redact(&stdout).chars().take(32000).collect())
}

pub fn start(plan_token: String) -> Result<WorkbenchOperation, String> {
    let mut state = state().lock().map_err(|_| "操作状态不可用")?;
    if state
        .operations
        .iter()
        .any(|o| ["running", "verifying", "cancel_requested"].contains(&o.public.state.as_str()))
    {
        return Err("已有管理操作进行中，请等待完成".into());
    }
    let pending = state
        .plans
        .remove(&plan_token)
        .ok_or("预览不存在或已执行，请重新预览")?;
    if pending.created.elapsed() >= PLAN_TTL {
        return Err("预览已过期，请重新预览".into());
    }
    if fingerprint(Path::new(&pending.public.program))? != pending.fingerprint {
        return Err("管理器文件或 PATH 已变化，请重新预览".into());
    }
    let id = token();
    let public = WorkbenchOperation {
        id: id.clone(),
        tool: pending.public.request.tool.clone(),
        operation: pending.public.request.operation.clone(),
        state: "running".into(),
        started_at_ms: now_ms(),
        finished_at_ms: None,
        command: format!(
            "{} {}",
            pending.public.program,
            pending.public.args.join(" ")
        ),
        logs: String::new(),
        exit_code: None,
        verification: String::new(),
    };
    let cancelled = Arc::new(AtomicBool::new(false));
    while state.operations.len() >= 30 {
        state.operations.pop_front();
    }
    state.operations.push_back(Operation {
        public: public.clone(),
        cancelled: cancelled.clone(),
        output: Vec::new(),
        truncated: false,
    });
    drop(state);
    // 锁放开之后再推：notify() 重新列举时要拿同一把 state 锁。
    crate::activity::notify();
    std::thread::spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            execute(&id, &pending.public, &cancelled)
        }));
        if result.is_err() {
            update(&id, |record| {
                record.public.state = "failed".into();
                record.public.finished_at_ms = Some(now_ms());
                record.public.verification = "管理任务异常结束，请重新检测实际状态。".into();
            });
        }
    });
    Ok(public)
}

/// Returns whether the public state changed. Only those transitions reach the
/// activity feed: stdout arrives in chunks, and rebuilding the whole list for
/// every chunk would flood the panel with pushes it cannot use.
fn update(id: &str, change: impl FnOnce(&mut Operation)) -> bool {
    let changed = {
        let Ok(mut state) = state().lock() else {
            return false;
        };
        match state.operations.iter_mut().find(|r| r.public.id == id) {
            Some(record) => {
                let before = record.public.state.clone();
                change(record);
                before != record.public.state
            }
            None => false,
        }
    };
    if changed {
        // state 锁已放开，notify() 里的 list() 才能再锁它。
        crate::activity::notify();
    }
    changed
}

fn execute(id: &str, plan: &WorkbenchPlan, cancelled: &AtomicBool) {
    {
        match installed_evidence(&plan.request, Path::new(&plan.program)) {
            Ok(evidence) if normalize_evidence(&evidence) == normalize_evidence(&plan.evidence) => {
            }
            _ => {
                update(id, |record| {
                    record.public.state = "failed".into();
                    record.public.finished_at_ms = Some(now_ms());
                    record.public.verification =
                        "管理器安装记录在预览后变化或无法复核，未执行变更。请重新预览。".into();
                });
                return;
            }
        }
    }
    let callback_id = id.to_string();
    let observer: crate::process::OutputObserver = Arc::new(move |bytes, _stderr| {
        update(&callback_id, |record| {
            let keep = bytes
                .len()
                .min(MAX_LOG_BYTES.saturating_sub(record.output.len()));
            record.output.extend_from_slice(&bytes[..keep]);
            record.truncated |= keep < bytes.len();
        });
    });
    let result = crate::process::run_observed(
        Command::new(&plan.program)
            .args(&plan.args)
            .current_dir(&plan.directory),
        Duration::from_secs(900),
        Some(cancelled),
        Some(observer),
    );
    let (state_name, code, verification) = match result {
        Err(error) => (
            if cancelled.load(Ordering::Acquire) {
                "cancelled"
            } else {
                "failed"
            },
            None,
            error,
        ),
        Ok(output) if !output.status.success() => (
            "failed",
            output.status.code(),
            "命令执行失败；请查看日志并重新检测。已发生的变更不自动回滚。".into(),
        ),
        Ok(output) => {
            update(id, |record| record.public.state = "verifying".into());
            let (verified, evidence) = verify(plan);
            (
                if verified {
                    "succeeded"
                } else {
                    "needs_verification"
                },
                output.status.code(),
                evidence,
            )
        }
    };
    update(id, |record| {
        record.public.state = state_name.into();
        record.public.exit_code = code;
        record.public.verification = redact(&verification);
        record.public.finished_at_ms = Some(now_ms());
    });
    crate::audit::audit_command_ok(
        "workbench_operation_finished",
        serde_json::json!({"tool": plan.request.tool, "operation": plan.request.operation, "provider": plan.request.provider, "state": state_name}),
    );
}

fn normalize_evidence(evidence: &str) -> String {
    evidence
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.chars().all(|c| "-\\/| ".contains(c)))
        .collect::<Vec<_>>()
        .join("\n")
}

fn verify(plan: &WorkbenchPlan) -> (bool, String) {
    let request = &plan.request;
    let (mut evidence, present) = if request.provider == "winget" {
        match super::installation::check_with_program(
            &request.tool,
            &request.scope,
            Path::new(&plan.program),
        ) {
            Ok(check) => {
                let present = check
                    .versions
                    .iter()
                    .any(|version| version == request.version.trim());
                if request.operation == "uninstall" {
                    return (check.status == "not_found" || (check.status == "verified" && !present),
                        format!("卸载后所选作用域的 WinGet 记录复查：\n{}\n需另行检查依赖该版本的项目。", check.evidence));
                }
                (check.evidence, check.status == "verified" && present)
            }
            Err(error) => {
                return (
                    false,
                    format!("命令已成功退出，但 WinGet 安装记录未确认：{error}"),
                )
            }
        }
    } else {
        let evidence = match installed_evidence(request, Path::new(&plan.program)) {
            Ok(value) => value,
            Err(error) => {
                return (
                    false,
                    format!("命令已成功退出，但管理器记录未确认：{error}"),
                )
            }
        };
        let present = contains_version(&evidence, request.version.trim());
        if request.operation == "uninstall" {
            return (
                !present,
                format!("卸载命令已退出。管理器复查：\n{evidence}\n需另行检查依赖该版本的项目。"),
            );
        }
        (evidence, present)
    };
    if request.operation == "use" {
        let args: &[&str] = match request.provider.as_str() {
            "rustup" => &["show", "active-toolchain"],
            "nvm" => &["current"],
            "uv" => &["python", "list", "--only-installed"],
            _ => &[],
        };
        if let Ok(value) = probe(Path::new(&plan.program), args, Path::new(&plan.directory)) {
            evidence = value;
        }
        // uv entrypoints do not mutate the running app/shell PATH.
        if request.provider == "uv" {
            return (
                false,
                format!("管理器已执行默认设置，当前终端是否命中新版本仍待验证。\n{evidence}"),
            );
        }
    }
    let target = if request.tool == "rustc" {
        "rustc"
    } else {
        request.tool.as_str()
    };
    let active = resolve(target).and_then(|path| {
        probe(
            &path,
            spec(target)?.version_args,
            Path::new(&plan.directory),
        )
        .map(|value| format!("{}\n{value}", path.display()))
    });
    match active {
        Ok(value) => {
            let matched = contains_version(&value, request.version.trim());
            let channel = request.provider == "rustup" && ["stable", "beta", "nightly"].contains(&request.version.as_str());
            let active_channel = channel && probe(Path::new(&plan.program), &["show", "active-toolchain"], Path::new(&plan.directory))
                .is_ok_and(|active| contains_version(&active, request.version.trim()));
            (present && (matched || active_channel), format!("管理器记录：\n{evidence}\n\n应用进程 PATH 命中：\n{value}\n只验证版本命令；不代表依赖安装、编译、链接或现有终端均正常。"))
        }
        Err(error) => (false, format!("管理器记录：\n{evidence}\n\n应用进程尚未验证可用性：{error}。可重启应用后重新检测。")),
    }
}

pub fn list() -> Result<Vec<WorkbenchOperation>, String> {
    let state = state().lock().map_err(|_| "操作状态不可用")?;
    Ok(state
        .operations
        .iter()
        .rev()
        .map(|record| {
            let mut public = record.public.clone();
            public.logs = redact(&String::from_utf8_lossy(&record.output));
            if record.truncated {
                public.logs.push_str("\n[日志已截断至 128 KiB]");
            }
            public
        })
        .collect())
}

pub fn cancel(id: String) -> Result<(), String> {
    {
        let mut state = state().lock().map_err(|_| "操作状态不可用")?;
        let record = state
            .operations
            .iter_mut()
            .find(|r| r.public.id == id)
            .ok_or("任务不存在")?;
        if !["running", "cancel_requested"].contains(&record.public.state.as_str()) {
            return Err("任务已结束或正在只读验证，不能取消".into());
        }
        record.cancelled.store(true, Ordering::Release);
        record.public.state = "cancel_requested".into();
    }
    // 同上：先放锁再推送。
    crate::activity::notify();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(
        tool: &str,
        provider: &str,
        operation: &str,
        version: &str,
    ) -> WorkbenchActionRequest {
        WorkbenchActionRequest {
            tool: tool.into(),
            provider: provider.into(),
            operation: operation.into(),
            version: version.into(),
            scope: "user".into(),
        }
    }
    #[test]
    fn management_is_allowlisted_and_versions_are_arguments() {
        for bad in [
            "",
            "latest",
            "1.2;echo",
            "1 & whoami",
            "--help",
            "1\n2",
            "1%PATH%",
        ] {
            assert!(
                command_for(&request("go", "winget", "install", bad)).is_err(),
                "{bad}"
            );
        }
        assert!(command_for(&request("python", "winget", "install", "3.12.0")).is_err());
        assert!(command_for(&request("go", "rustup", "install", "stable")).is_err());
        let (_, args, _) = command_for(&request("rustc", "rustup", "install", "stable")).unwrap();
        assert_eq!(args, ["toolchain", "install", "stable", "--no-self-update"]);
        assert!(command_for(&request("go", "winget", "upgrade", "1.26.0"))
            .unwrap()
            .1
            .contains(&"GoLang.Go".into()));
    }
    #[test]
    fn version_matching_does_not_confuse_minor_or_patch_prefixes() {
        assert!(contains_version(
            "go version go1.26.0 windows/amd64",
            "1.26.0"
        ));
        assert!(!contains_version(
            "go version go1.26.10 windows/amd64",
            "1.26.1"
        ));
        assert!(contains_version(
            "stable-x86_64-pc-windows-msvc (default)",
            "stable-x86_64-pc-windows-msvc"
        ));
        assert!(rust_version("stable-x86_64-pc-windows-msvc"));
        assert!(rust_version("1.94.0-x86_64-pc-windows-msvc"));
        assert!(contains_version("v22.1.0", "22.1.0"));
        assert!(contains_version(
            "cpython-3.12.8-windows-x86_64-none",
            "3.12.8"
        ));
        assert!(!contains_version("3.12.80", "3.12.8"));
        assert!(!contains_version("v22.10.0", "22.1.0"));
        assert!(contains_version(
            "stable-x86_64-pc-windows-msvc (default)",
            "stable"
        ));
    }
    #[test]
    fn activity_feed_only_sees_state_transitions_not_log_chunks() {
        let id = token();
        state().lock().unwrap().operations.push_back(Operation {
            public: WorkbenchOperation {
                id: id.clone(),
                tool: "go".into(),
                operation: "install".into(),
                state: "succeeded".into(),
                started_at_ms: 0,
                finished_at_ms: None,
                command: String::new(),
                logs: String::new(),
                exit_code: None,
                verification: String::new(),
            },
            cancelled: Arc::new(AtomicBool::new(false)),
            output: Vec::new(),
            truncated: false,
        });
        // 日志分块不是状态变化：不推，否则 stdout 每来一块就重建一次活动列表。
        assert!(!update(&id, |record| record
            .output
            .extend_from_slice(b"chunk")));
        // 状态真变了才推。
        assert!(update(&id, |record| record.public.state = "verifying".into()));
        state()
            .lock()
            .unwrap()
            .operations
            .retain(|record| record.public.id != id);
    }
    #[test]
    fn fabricated_or_consumed_plan_cannot_execute() {
        assert!(start("not-a-real-plan".into()).is_err());
    }
}
