//! DSH 插件更新（Flavor v2）：清单、预演、安装、校验与回滚。
//!
//! 只写 profile 自己的 package.json / pnpm-lock.yaml / .plugin-backup-*；
//! daemon 的 home 与 artifact 目录一律只读。

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub mod dto;
pub mod inventory;
pub mod pathutil;
mod registry;
mod spawn;

pub use dto::*;
pub use inventory::build_inventory;

const SETTINGS_FILE: &str = "dsh-plugins.toml";
const SNAPSHOT_PREFIX: &str = ".plugin-backup-";

// ───────────────────────────── 基础工具 ─────────────────────────────

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn now_iso() -> String {
    chrono::Local::now()
        .format("%Y-%m-%dT%H:%M:%S%.3f%:z")
        .to_string()
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// 5 分钟一桶的确认 token，与工具箱其他安装动作一致。
fn confirm_token(action: &str, subject: &str) -> String {
    use sha2::{Digest, Sha256};
    let bucket = now_secs() / 300;
    let payload = format!("lml-tool-dsh-{action}-{subject}-{bucket}");
    format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(payload.as_bytes()))
    )
}

fn check_confirm(action: &str, subject: &str, token: &str) -> Result<(), String> {
    if token.is_empty() {
        return Err("缺少确认：请先在页面中确认".into());
    }
    if token == confirm_token(action, subject) {
        return Ok(());
    }
    use sha2::{Digest, Sha256};
    let bucket = (now_secs() / 300).saturating_sub(1);
    let prev = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(
            format!("lml-tool-dsh-{action}-{subject}-{bucket}").as_bytes()
        ))
    );
    if token == prev {
        Ok(())
    } else {
        Err("确认已过期：界面状态可能已变化，请重新确认".into())
    }
}

fn config_path() -> PathBuf {
    crate::paths::config_dir().join(SETTINGS_FILE)
}

// ───────────────────────────── 设置 ─────────────────────────────

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PluginUpdateSettings {
    /// 最近使用的 profile 目录。
    pub profile: String,
    /// 只装补丁、跳过预发布。
    pub safe_mode: bool,
    /// 允许安装预发布版本。
    pub allow_prerelease: bool,
    /// 新版本至少已发布多少小时才安装。
    pub min_release_age_hours: f64,
    /// 安装前结束占用进程。
    pub stop_runtime: bool,
    /// 安装后拉起并做健康校验。
    pub verify_runtime: bool,
    /// 安装前自动创建快照。
    pub auto_snapshot: bool,
}

impl Default for PluginUpdateSettings {
    fn default() -> Self {
        Self {
            profile: String::new(),
            safe_mode: true,
            allow_prerelease: false,
            min_release_age_hours: 24.0,
            stop_runtime: true,
            verify_runtime: true,
            auto_snapshot: true,
        }
    }
}

pub fn load_settings() -> PluginUpdateSettings {
    let mut settings = fs::read_to_string(config_path())
        .ok()
        .and_then(|text| toml::from_str::<PluginUpdateSettings>(&text).ok())
        .unwrap_or_default();
    if settings.profile.trim().is_empty() {
        settings.profile = default_profile().unwrap_or_default();
    }
    settings
}

pub fn save_settings(mut settings: PluginUpdateSettings) -> Result<PluginUpdateSettings, String> {
    if settings.profile.trim().is_empty() {
        settings.profile = default_profile().unwrap_or_default();
    }
    let path = config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let text = toml::to_string_pretty(&settings).map_err(|error| error.to_string())?;
    crate::atomic_file::write(&path, text.as_bytes())?;
    Ok(settings)
}

pub fn settings_confirm_token() -> String {
    confirm_token("settings", "plugin-update")
}

pub fn save_settings_confirmed(
    settings: PluginUpdateSettings,
    token: &str,
) -> Result<PluginUpdateSettings, String> {
    check_confirm("settings", "plugin-update", token)?;
    save_settings(settings)
}

// ───────────────────────────── profile 解析 ─────────────────────────────

fn dsh_home() -> PathBuf {
    std::env::var_os("DSH_HOME")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".dsh")))
        .unwrap_or_else(|| PathBuf::from(".dsh"))
}

pub fn dsh_home_display() -> String {
    dsh_home().to_string_lossy().to_string()
}

fn profiles_root() -> PathBuf {
    dsh_home().join("profiles")
}

fn default_profile() -> Option<String> {
    let root = profiles_root();
    let preferred = root.join("desktop");
    if preferred.join("package.json").exists() {
        return Some(preferred.to_string_lossy().to_string());
    }
    let mut found = fs::read_dir(&root)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.join("package.json").exists())
        .collect::<Vec<_>>();
    found.sort();
    found.first().map(|path| path.to_string_lossy().to_string())
}

pub fn resolve_profile(profile: Option<&str>) -> Result<PathBuf, String> {
    let candidate = profile
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| default_profile().map(PathBuf::from))
        .ok_or_else(|| "没有找到 DSH profile：请先运行一次 DeepSeek Harness".to_string())?;
    if !candidate.join("package.json").exists() {
        return Err(format!(
            "{} 里没有 package.json",
            candidate.to_string_lossy()
        ));
    }
    Ok(candidate)
}

// ───────────────────────────── 命令执行 ─────────────────────────────

fn tool_env() -> Vec<(String, String)> {
    let mut env = vec![
        ("NO_COLOR".to_string(), "1".to_string()),
        ("NPM_CONFIG_FUND".to_string(), "false".to_string()),
        ("NPM_CONFIG_AUDIT".to_string(), "false".to_string()),
    ];
    // 本机 npmrc 指向内网私服；系统代理常常指向不可用的本地代理，会让 npm 请求直接失败。
    for key in ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"] {
        if std::env::var(key).is_ok() {
            env.push((key.to_string(), String::new()));
        }
    }
    if let Some(npm_bin) = dirs::home_dir().map(|home| home.join("AppData").join("npm")) {
        if npm_bin.exists() {
            let path = std::env::var("PATH").unwrap_or_default();
            env.push((
                "PATH".to_string(),
                format!("{};{}", npm_bin.to_string_lossy(), path),
            ));
        }
    }
    env
}

/// 查询类命令（版本、清单、pnpm -v）的上限：卡住的 registry 请求不该无限等。
const QUERY_TIMEOUT: Duration = Duration::from_secs(60);
/// pnpm 安装与回滚的上限。冷缓存装一组插件在 Windows 上要几分钟，但卡死的下载会一直挂着；
/// 二十分钟足够正常安装跑完，剩下的等待由用户按「取消」结束。
const INSTALL_TIMEOUT: Duration = Duration::from_secs(20 * 60);
/// 停止与拉起 daemon 的脚本上限：脚本本身只做端口探测和进程管理。
const DAEMON_TIMEOUT: Duration = Duration::from_secs(90);

/// 一次安装/回滚的取消把手。命令层持有副本交给统一任务面板，这里只负责把同一个标志
/// 传给每个子进程，并在步骤之间检查它。
#[derive(Clone, Default)]
pub struct RunControl {
    cancel: Arc<AtomicBool>,
}
impl RunControl {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn flag(&self) -> Arc<AtomicBool> {
        self.cancel.clone()
    }
    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Acquire)
    }
}

/// 同一时刻只允许一次安装或回滚：两次并发改写 package.json 会把清单写成两半。
static ACTIVE_RUN: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);
struct ActiveGuard;
impl Drop for ActiveGuard {
    fn drop(&mut self) {
        *ACTIVE_RUN.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }
}
fn begin_run(control: &RunControl) -> Result<ActiveGuard, String> {
    let mut slot = ACTIVE_RUN.lock().unwrap_or_else(|p| p.into_inner());
    if slot.is_some() {
        return Err("已有安装或回滚正在进行，请等它结束或先取消".into());
    }
    *slot = Some(control.flag());
    Ok(ActiveGuard)
}
/// 页面「取消安装」按钮的入口：取消当前那一次运行。
pub fn cancel_active_run() -> bool {
    let slot = ACTIVE_RUN.lock().unwrap_or_else(|p| p.into_inner());
    match slot.as_ref() {
        Some(flag) => {
            flag.store(true, Ordering::Release);
            true
        }
        None => false,
    }
}

/// 启动子进程。Windows 上必须带 CREATE_NO_WINDOW：否则每调用一次 pnpm / node 都会闪出控制台窗口。
/// 一律走 process::run_observed：它把进程挂进 Job Object，超时或取消时杀掉整棵进程树。
fn run_controlled(
    program: &str,
    args: &[&str],
    cwd: Option<&Path>,
    timeout: Duration,
    control: Option<&RunControl>,
) -> (bool, String, String) {
    let mut command = spawn::hidden_command(program);
    command.args(args);
    if let Some(dir) = cwd {
        command.current_dir(dir);
    }
    for (key, value) in tool_env() {
        command.env(key, value);
    }
    let flag = control.map(RunControl::flag);
    match crate::process::run_observed(&mut command, timeout, flag.as_deref(), None) {
        Ok(output) => (
            output.status.success(),
            String::from_utf8_lossy(&output.stdout).to_string(),
            String::from_utf8_lossy(&output.stderr).to_string(),
        ),
        // 超时与取消都以失败返回，错误文本里写清是哪种。
        Err(error) => (false, String::new(), error),
    }
}

fn run_raw(program: &str, args: &[&str], cwd: Option<&Path>) -> (bool, String, String) {
    run_controlled(program, args, cwd, QUERY_TIMEOUT, None)
}

fn run_lines(program: &str, args: &[&str], cwd: Option<&Path>) -> (bool, Vec<String>) {
    split_lines(run_raw(program, args, cwd))
}

fn run_lines_timed(
    program: &str,
    args: &[&str],
    cwd: Option<&Path>,
    timeout: Duration,
) -> (bool, Vec<String>) {
    split_lines(run_controlled(program, args, cwd, timeout, None))
}

/// 安装/回滚路径：带取消标志与安装级超时。
fn run_lines_controlled(
    program: &str,
    args: &[&str],
    cwd: Option<&Path>,
    control: &RunControl,
) -> (bool, Vec<String>) {
    split_lines(run_controlled(
        program,
        args,
        cwd,
        INSTALL_TIMEOUT,
        Some(control),
    ))
}

fn split_lines((ok, stdout, stderr): (bool, String, String)) -> (bool, Vec<String>) {
    let mut lines = stdout.lines().map(str::to_string).collect::<Vec<_>>();
    lines.extend(stderr.lines().map(str::to_string));
    (ok, lines)
}

/// PATH 查找走文件系统，不启动 `where.exe`。
#[allow(dead_code)]
fn which(program: &str) -> Option<String> {
    pathutil::executable_display(program)
}

/// 找到可直接 `Command::new` 的 pnpm 入口。
/// Windows 的 `where pnpm` 先返回 pnpm.ps1 / pnpm（shell 脚本），CreateProcess 跑不了它们，
/// 所以只在无扩展名的候选失败时才回退到 .cmd。
pub fn pnpm_path() -> Option<String> {
    pathutil::executable_display("pnpm")
}

pub fn git_path() -> Option<String> {
    pathutil::executable_display("git")
}

pub fn node_path() -> Option<String> {
    pathutil::executable_display("node")
}

/// 读 npm / pnpm 的 registry：优先 profile 目录的 .npmrc，其次用户 .npmrc，都不启动子进程。
pub fn registry_from_files(profile: &Path) -> String {
    let mut candidates = vec![profile.join(".npmrc")];
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".npmrc"));
    }
    if let Ok(explicit) = std::env::var("NPM_CONFIG_USERCONFIG") {
        candidates.push(PathBuf::from(explicit));
    }
    for file in candidates {
        let Ok(text) = fs::read_to_string(&file) else {
            continue;
        };
        for line in text.lines() {
            let line = line.trim();
            if let Some(value) = line.strip_prefix("registry=") {
                let value = value.trim();
                if value.starts_with("http") {
                    return value.to_string();
                }
            }
        }
    }
    "https://registry.npmjs.org/".to_string()
}

// ───────────────────────────── 快照 ─────────────────────────────

fn backup_dirs(profile: &Path) -> Vec<PathBuf> {
    let mut dirs = fs::read_dir(profile)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_dir()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .map(|name| name.starts_with(SNAPSHOT_PREFIX))
                    .unwrap_or(false)
        })
        .collect::<Vec<_>>();
    dirs.sort();
    dirs
}

pub fn create_snapshot(profile: &Path, reason: &str) -> Result<RollbackCheckpointDto, String> {
    let id = format!("{}{}", SNAPSHOT_PREFIX, stamp());
    let dir = profile.join(&id);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    for name in ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"] {
        let source = profile.join(name);
        if source.exists() {
            fs::copy(&source, dir.join(name)).map_err(|error| error.to_string())?;
        }
    }
    let _ = fs::write(
        dir.join("snapshot.json"),
        serde_json::json!({ "reason": reason, "at": now_iso() }).to_string(),
    );
    Ok(RollbackCheckpointDto {
        id,
        at: now_iso(),
        reason: reason.to_string(),
    })
}

pub fn snapshots(profile: Option<&str>) -> Result<Vec<RollbackCheckpointDto>, String> {
    let profile = resolve_profile(profile)?;
    let mut out = Vec::new();
    for dir in backup_dirs(&profile).into_iter().rev() {
        let id = dir
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default()
            .to_string();
        let meta = fs::read_to_string(dir.join("snapshot.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
        out.push(RollbackCheckpointDto {
            at: meta
                .as_ref()
                .and_then(|value| value.get("at"))
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string(),
            reason: meta
                .as_ref()
                .and_then(|value| value.get("reason"))
                .and_then(|value| value.as_str())
                .unwrap_or("自动快照")
                .to_string(),
            id,
        });
    }
    Ok(out)
}

// ───────────────────────────── 原生系统信息 ─────────────────────────────

/// 进程启动时间（Windows 原生），用于判断是不是同一个 pid 被复用。
#[cfg(windows)]
fn process_started_at(pid: u32) -> i64 {
    use windows::Win32::{
        Foundation::{CloseHandle, FILETIME},
        System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    };
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return 0;
        };
        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let ok = GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user).is_ok();
        let _ = CloseHandle(handle);
        if !ok {
            return 0;
        }
        (((creation.dwHighDateTime as i64) << 32) | creation.dwLowDateTime as i64).max(0)
    }
}

#[cfg(not(windows))]
fn process_started_at(_pid: u32) -> i64 {
    0
}

/// 当前正在运行的 daemon：以 pid + 启动时间双重确认，避免把复用 pid 的新进程当作旧 daemon。
fn running_daemon(profile: &Path, name: &str, port: u16, started_at: i64) -> Option<u32> {
    let pid = port_listener(port)?;
    if !profile.join("node_modules").join(name).exists() {
        return None;
    }
    if started_at > 0 && process_started_at(pid) != started_at {
        return None;
    }
    Some(pid)
}

// ───────────────────────────── 清单 ─────────────────────────────

pub async fn inventory(profile: Option<&str>) -> Result<PluginInventoryDto, String> {
    let profile = resolve_profile(profile)?;
    let settings = load_settings();
    // 版本信息从 registry 走 HTTP，这里直接放到异步任务里并发查询，页面可以先出表再补结果。
    build_inventory_async(profile, settings).await
}

async fn build_inventory_async(
    profile: PathBuf,
    settings: PluginUpdateSettings,
) -> Result<PluginInventoryDto, String> {
    crate::blocking::run(move || build_inventory(&profile, &settings)).await?
}

/// 某个插件的可选版本，供安装前选择目标版本。
pub async fn versions(
    profile: Option<&str>,
    name: &str,
    installed: &str,
    min_release_age_hours: f64,
) -> Result<Vec<PluginVersionDto>, String> {
    let profile = resolve_profile(profile)?;
    let name = name.to_string();
    let installed = installed.to_string();
    crate::blocking::run(move || {
        inventory::versions(&profile, &name, &installed, min_release_age_hours)
    })
    .await
}

// ───────────────────────────── 预演 ─────────────────────────────

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRequestDto {
    #[serde(default)]
    pub profile: String,
    #[serde(default)]
    pub plugins: Vec<String>,
    /// 用户指定的目标版本：插件名 → 版本号。缺省时取 registry 的最新版本。
    #[serde(default)]
    pub targets: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub include_nested: bool,
    #[serde(default)]
    pub safe_mode: bool,
    #[serde(default)]
    pub allow_prerelease: bool,
    #[serde(default = "default_age_hours")]
    pub min_release_age_hours: f64,
    #[serde(default)]
    pub stop_runtime: bool,
}

fn default_age_hours() -> f64 {
    24.0
}

pub async fn plan(request: PlanRequestDto) -> Result<PluginPlanDto, String> {
    let profile = resolve_profile(Some(&request.profile))?;
    crate::blocking::run(move || build_plan(&profile, &request)).await?
}

fn build_plan(profile: &Path, request: &PlanRequestDto) -> Result<PluginPlanDto, String> {
    let mut settings = load_settings();
    settings.safe_mode = request.safe_mode;
    settings.allow_prerelease = request.allow_prerelease;
    settings.min_release_age_hours = request.min_release_age_hours;
    settings.stop_runtime = request.stop_runtime;

    let inventory = build_inventory(profile, &settings)?;
    let picked = request.plugins.iter().cloned().collect::<HashSet<String>>();

    let mut changes = Vec::new();
    let mut skipped = Vec::new();
    for row in &inventory.rows {
        if !picked.is_empty() && !picked.contains(&row.name) {
            continue;
        }
        if let Some(target) = request.targets.get(&row.name) {
            match chosen_change(row, target) {
                Ok(change) => changes.push(change),
                Err(reason) => skipped.push(reason),
            }
            continue;
        }
        match row.state {
            PluginUpdateState::Outdated => changes.push(PluginChangeDto {
                name: row.name.clone(),
                current: row.installed.clone(),
                target: row.latest.clone(),
                scope: if row.source == PluginSourceKind::Git {
                    "git".into()
                } else {
                    "manifest".into()
                },
                from: row.version_spec.clone(),
                to: row.latest.clone(),
                reason: "可更新".into(),
            }),
            PluginUpdateState::Current => skipped.push(format!("{} 已是最新", row.name)),
            PluginUpdateState::Quarantined => skipped.push(format!(
                "{} 的 {} 仍在冷却期，pnpm 会拒绝安装；需在 minimumReleaseAgeExclude 放行后重试",
                row.name, row.latest
            )),
            PluginUpdateState::Prerelease => skipped.push(format!("{} 只有预发布版本", row.name)),
            PluginUpdateState::Local => skipped.push(format!("{} 是本地目录", row.name)),
            PluginUpdateState::Unknown => skipped.push(format!("{} 查询失败，已跳过", row.name)),
        }
    }

    let mut notes = Vec::new();
    if request.include_nested {
        if let Some(note) = nested_note(profile, &inventory.rows, &changes) {
            notes.push(note);
        }
    }

    let strategy = if changes.iter().any(|change| change.scope == "git") {
        "git".to_string()
    } else if changes.is_empty() {
        "none".to_string()
    } else {
        "pnpm".to_string()
    };
    let lock = profile.join("pnpm-lock.yaml").exists();
    let processes = detect_processes(profile, &changes, settings.stop_runtime);
    let system = inventory::system_check(profile, &inventory);

    let mut warnings = Vec::new();
    if !system.node_ok {
        warnings.push(format!(
            "当前 Node {} 不满足部分插件的 engines 要求",
            system.node_version
        ));
    }
    if !system.writable {
        warnings.push("profile 目录不可写".into());
    }
    if strategy == "pnpm" && !lock {
        warnings.push("profile 没有 pnpm-lock.yaml，将退回普通安装".into());
    }
    if changes.is_empty() {
        skipped.push("没有需要安装的更新".into());
    }
    let command = if strategy == "pnpm" {
        if lock {
            "pnpm install --frozen-lockfile".to_string()
        } else {
            "pnpm install".to_string()
        }
    } else if strategy == "git" {
        "git pull --ff-only".to_string()
    } else {
        String::new()
    };

    Ok(PluginPlanDto {
        profile: profile.to_string_lossy().to_string(),
        strategy,
        require_frozen: lock,
        changes,
        processes,
        skipped,
        notes,
        warnings,
        system,
        command,
        exit_code_on_apply: 0,
    })
}

fn nested_note(
    profile: &Path,
    rows: &[PluginRowDto],
    changes: &[PluginChangeDto],
) -> Option<String> {
    let lock = fs::read_to_string(profile.join("pnpm-lock.yaml")).ok()?;
    let targets = changes
        .iter()
        .map(|change| change.name.clone())
        .collect::<Vec<_>>();
    if targets.is_empty() {
        return None;
    }
    let related = rows
        .iter()
        .filter(|row| {
            targets
                .iter()
                .any(|target| row.name.starts_with(target.as_str()))
        })
        .map(|row| row.name.clone())
        .collect::<Vec<_>>();
    if related.is_empty() || lock.is_empty() {
        None
    } else {
        Some(format!(
            "锁文件中还有 {} 个同名子包，会在同一次安装里一并解析",
            related.len()
        ))
    }
}

// ───────────────────────────── 进程占用 ─────────────────────────────

fn package_dir(profile: &Path, name: &str) -> Option<PathBuf> {
    let dir = profile.join("node_modules").join(name);
    if dir.exists() {
        Some(dir)
    } else {
        None
    }
}

/// 端口占用走 IP Helper 的 TCP 表，不启动 netstat。
fn port_listener(port: u16) -> Option<u32> {
    if port == 0 {
        return None;
    }
    crate::native_ports::listener_pid(port)
}

fn process_spec(name: &str) -> Option<(bool, u16)> {
    match name {
        "dsh-open-artifact" => Some((true, 4800)),
        "dsh-ego-browser" => Some((false, 0)),
        _ => None,
    }
}

fn detect_processes(
    profile: &Path,
    changes: &[PluginChangeDto],
    stop_runtime: bool,
) -> Vec<RuntimeProcessDto> {
    let mut out = Vec::new();
    for change in changes {
        let Some((self_restart, port)) = process_spec(&change.name) else {
            continue;
        };
        let Some(dir) = package_dir(profile, &change.name) else {
            continue;
        };
        let pid = running_daemon(profile, &change.name, port, 0).unwrap_or(0);
        out.push(RuntimeProcessDto {
            name: change.name.clone(),
            pid,
            port,
            version: change.current.clone(),
            start_command: if self_restart {
                format!(
                    "node scripts/open-artifact.mjs daemon ensure\n{}",
                    dir.display()
                )
            } else {
                String::new()
            },
            stop_command: if self_restart && pid > 0 {
                format!(
                    "node scripts/open-artifact.mjs daemon stop\n{}",
                    dir.display()
                )
            } else {
                String::new()
            },
            status_command: if self_restart {
                format!(
                    "node scripts/open-artifact.mjs daemon status\n{}",
                    dir.display()
                )
            } else {
                String::new()
            },
            self_restart,
            stop_now: stop_runtime && pid > 0,
        });
    }
    out
}

pub fn running_processes(profile: Option<&str>) -> Result<Vec<RuntimeProcessDto>, String> {
    let profile = resolve_profile(profile)?;
    let installed = build_inventory(&profile, &load_settings())?;
    let names = installed
        .rows
        .iter()
        .map(|row| row.name.clone())
        .collect::<Vec<_>>();
    let changes = names
        .into_iter()
        .filter_map(|name| {
            process_spec(&name).map(|_| PluginChangeDto {
                name: name.clone(),
                current: String::new(),
                target: String::new(),
                scope: String::new(),
                from: String::new(),
                to: String::new(),
                reason: String::new(),
            })
        })
        .collect::<Vec<_>>();
    Ok(detect_processes(&profile, &changes, true))
}

// ───────────────────────────── 安装 ─────────────────────────────

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyRequestDto {
    pub profile: String,
    #[serde(default)]
    pub plugins: Vec<String>,
    /// 与预演一致的目标版本：插件名 → 版本号。缺省时取 registry 的最新版本。
    #[serde(default)]
    pub targets: std::collections::BTreeMap<String, String>,
    pub confirm_token: String,
    #[serde(default)]
    pub dry_run: bool,
}

pub fn apply_confirm_token(profile: &str, plugins: &[String]) -> Result<String, String> {
    // 令牌必须由 apply 实际执行的同一份规范化结果生成：选择顺序、重复项、空列表展开
    // 只要有一处不一致，"开始安装"就会永远报确认已过期。
    let plugins = canonical_plugins(profile, plugins)?;
    Ok(confirm_token("apply", &subject(profile, &plugins)))
}

fn subject(profile: &str, plugins: &[String]) -> String {
    format!("{}|{}", profile, plugins.join(","))
}

pub fn apply(
    request: ApplyRequestDto,
    control: &RunControl,
    on_event: impl FnMut(PluginRunEvent) -> bool,
) -> Result<PluginRunDto, String> {
    let _guard = begin_run(control)?;
    let profile = resolve_profile(Some(&request.profile))?;
    let plugins = canonical_plugins(&request.profile, &request.plugins)?;
    check_confirm(
        "apply",
        &subject(&request.profile, &plugins),
        &request.confirm_token,
    )?;
    if request.dry_run {
        return Ok(PluginRunDto {
            ok: true,
            cancelled: false,
            strategy: "none".into(),
            message: "预演完成，未安装".into(),
            steps: vec!["dry-run：未做任何改动".into()],
            snapshot: None,
        });
    }
    run_install(&profile, &plugins, &request.targets, control, on_event)
}

fn canonical_plugins(profile: &str, plugins: &[String]) -> Result<Vec<String>, String> {
    let inventory = build_inventory(&resolve_profile(Some(profile))?, &load_settings())?;
    canonical_selection(&inventory.rows, plugins)
}

/// 令牌与安装共用的选择规范化：去空白、空列表展开为全部可更新项、排序去重。
fn canonical_selection(rows: &[PluginRowDto], plugins: &[String]) -> Result<Vec<String>, String> {
    let mut names = plugins
        .iter()
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .collect::<Vec<_>>();
    if names.is_empty() {
        // 不指定插件时安装所有"可更新"的项。
        names = rows
            .iter()
            .filter(|row| row.state == PluginUpdateState::Outdated)
            .map(|row| row.name.clone())
            .collect();
    }
    if names.is_empty() {
        return Err("没有需要安装的更新".into());
    }
    let known = rows
        .iter()
        .map(|row| row.name.as_str())
        .collect::<HashSet<_>>();
    for name in &names {
        if !known.contains(name.as_str()) {
            return Err(format!("{name} 不在当前 profile 的插件清单里"));
        }
    }
    names.sort();
    names.dedup();
    Ok(names)
}

pub fn rollback_confirm_token(profile: &str, snapshot: &str) -> String {
    confirm_token("rollback", &format!("{profile}|{snapshot}"))
}

pub fn rollback(
    profile: &str,
    snapshot: &str,
    token: &str,
    control: &RunControl,
    on_event: impl FnMut(PluginRunEvent) -> bool,
) -> Result<PluginRunDto, String> {
    let _guard = begin_run(control)?;
    let profile_path = resolve_profile(Some(profile))?;
    check_confirm("rollback", &format!("{profile}|{snapshot}"), token)?;
    restore_snapshot(&profile_path, snapshot, control, on_event)
}

fn restore_snapshot(
    profile: &Path,
    snapshot: &str,
    control: &RunControl,
    mut on_event: impl FnMut(PluginRunEvent) -> bool,
) -> Result<PluginRunDto, String> {
    let dir = profile.join(snapshot);
    if !dir.is_dir() {
        return Err(format!("找不到快照 {snapshot}"));
    }
    if !snapshot.starts_with(SNAPSHOT_PREFIX) {
        return Err("只能恢复 .plugin-backup-* 快照".into());
    }
    let mut steps = Vec::new();
    for name in ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"] {
        let source = dir.join(name);
        if source.exists() {
            let target = profile.join(name);
            fs::copy(&source, &target).map_err(|error| error.to_string())?;
            steps.push(format!("恢复 {name}"));
            on_event(PluginRunEvent {
                kind: "log".into(),
                plugin: String::new(),
                message: steps.last().cloned().unwrap_or_default(),
                progress: 0.0,
                phase: snapshot.to_string(),
            });
        }
    }
    let (ok, pnpm) = pnpm_available();
    if !ok {
        steps.push("未找到 pnpm，未重新安装".into());
    } else {
        let (success, lines) = run_lines_controlled(
            &pnpm,
            &["install", "--frozen-lockfile"],
            Some(profile),
            control,
        );
        steps.extend(lines.into_iter().filter(|line| !line.trim().is_empty()));
        if control.cancelled() {
            steps.push(
                "已取消：进程树已终止，快照文件已恢复，node_modules 可能未回到快照状态".into(),
            );
        } else if !success {
            steps.push("恢复快照后安装失败，请查看输出".into());
        }
    }
    Ok(PluginRunDto {
        ok: !control.cancelled(),
        cancelled: control.cancelled(),
        strategy: "rollback".into(),
        message: format!("已回滚到 {snapshot}"),
        steps,
        snapshot: Some(snapshot.to_string()),
    })
}

fn pnpm_available() -> (bool, String) {
    match pnpm_path() {
        Some(path) => (true, path),
        None => (false, String::new()),
    }
}

fn run_install(
    profile: &Path,
    plugins: &[String],
    targets_by_name: &std::collections::BTreeMap<String, String>,
    control: &RunControl,
    mut on_event: impl FnMut(PluginRunEvent) -> bool,
) -> Result<PluginRunDto, String> {
    let mut steps = Vec::new();
    let mut emit = |kind: &str, plugin: &str, message: String, progress: f64, phase: &str| {
        let event = PluginRunEvent {
            kind: kind.to_string(),
            plugin: plugin.to_string(),
            message: message.clone(),
            progress,
            phase: phase.to_string(),
        };
        if on_event(event) {
            steps.push(message);
        }
    };

    let inventory = build_inventory(profile, &load_settings())?;
    let targets = inventory
        .rows
        .iter()
        .filter(|row| plugins.iter().any(|name| name == &row.name))
        .collect::<Vec<_>>();
    let target_version = |row: &PluginRowDto| -> String {
        targets_by_name
            .get(&row.name)
            .cloned()
            .unwrap_or_else(|| row.latest.clone())
    };
    let outdated = targets
        .iter()
        .filter(|row| {
            row.state == PluginUpdateState::Outdated || targets_by_name.contains_key(&row.name)
        })
        .filter(|row| row.source != PluginSourceKind::Git && row.source != PluginSourceKind::Local)
        .map(|row| row.name.clone())
        .collect::<Vec<_>>();
    if outdated.is_empty() {
        // git 来源的插件不参与这里的安装，别让"都已是最新"盖过去。
        let git_selected = targets
            .iter()
            .filter(|row| row.source == PluginSourceKind::Git)
            .map(|row| row.name.as_str())
            .collect::<Vec<_>>();
        let message = if git_selected.is_empty() {
            "所选插件都已是最新".to_string()
        } else {
            format!(
                "所选插件都已是最新；{} 来自 git，需要在各自目录执行 git pull",
                git_selected.join("、")
            )
        };
        return Ok(PluginRunDto {
            ok: true,
            cancelled: false,
            strategy: "none".into(),
            message,
            steps,
            snapshot: None,
        });
    }

    let settings = load_settings();
    // 取消时给用户的说法要跟实际收尾一致：建过快照才会回退清单。
    let cancel_message = if settings.auto_snapshot {
        "已取消：pnpm 进程树已终止，清单与锁文件已回退，node_modules 可能停在半完成状态"
    } else {
        "已取消：pnpm 进程树已终止，清单保留目标版本；请重新安装后再使用"
    }
    .to_string();

    // 1. 快照
    let mut snapshot = None;
    if settings.auto_snapshot {
        emit("phase", "", "创建回滚快照".into(), 0.05, "snapshot");
        let created = create_snapshot(profile, "更新前自动快照")?;
        snapshot = Some(created.id.clone());
        emit("log", "", format!("快照 {}", created.id), 0.08, "snapshot");
    }

    // 取消发生在动文件之前时直接收尾：此时 daemon 还没停、清单也没改。
    if control.cancelled() {
        emit("log", "", cancel_message.clone(), 0.1, "snapshot");
        return Ok(PluginRunDto {
            ok: false,
            cancelled: true,
            strategy: "none".into(),
            message: cancel_message,
            steps,
            snapshot,
        });
    }

    // 2. 停止占用进程：必须看到端口空出来才继续
    let processes = detect_processes(
        profile,
        &plan_changes(&targets, &outdated),
        settings.stop_runtime,
    );
    let mut stuck = Vec::new();
    for process in &processes {
        if !process.self_restart {
            continue;
        }
        // 没探测到 pid 也要发 stop：daemon 可能换了端口，停止命令本身是幂等的，
        // 漏停会让安装撞上被占用的文件。
        emit(
            "phase",
            &process.name,
            if process.pid > 0 {
                format!("停止 {}（pid {}）", process.name, process.pid)
            } else {
                format!("停止 {}（未探测到 pid，按脚本停止）", process.name)
            },
            0.12,
            "stop",
        );
        if !stop_daemon_and_wait(profile, &process.name, process.port) {
            stuck.push(process.name.clone());
        }
    }
    if !stuck.is_empty() {
        // 进程还在写 node_modules 时安装会装到一半失败，宁可先停下来说明原因。
        let message = format!(
            "{} 没有停下来（端口仍被占用），已中止安装；请先手动停止再重试",
            stuck.join("、")
        );
        emit("phase", "", message.clone(), 0.15, "error");
        return Ok(PluginRunDto {
            ok: false,
            cancelled: false,
            strategy: "none".into(),
            message,
            steps,
            snapshot,
        });
    }

    // 3. 改写 manifest
    let manifest_path = profile.join("package.json");
    let original = fs::read_to_string(&manifest_path).map_err(|error| error.to_string())?;
    let mut manifest: serde_json::Value = serde_json::from_str(&original)
        .map_err(|error| format!("package.json 解析失败：{error}"))?;
    for name in &outdated {
        let Some(row) = targets.iter().find(|row| &row.name == name) else {
            continue;
        };
        if row.source == PluginSourceKind::Git {
            continue;
        }
        if let Some(deps) = manifest
            .get_mut("dependencies")
            .and_then(|value| value.as_object_mut())
        {
            deps.insert(name.clone(), serde_json::Value::String(target_version(row)));
        }
    }
    crate::atomic_file::write(
        &manifest_path,
        serde_json::to_string_pretty(&manifest)
            .map_err(|error| error.to_string())?
            .as_bytes(),
    )?;
    emit("phase", "", "已写入 package.json".into(), 0.2, "manifest");

    // 4. 安装
    let (has_pnpm, pnpm) = pnpm_available();
    let mut installed_ok = false;
    let mut install_error: Option<String> = None;
    // 锁文件原样留一份：放宽安装会重写它，失败回退时得能还原，
    // 否则 manifest 退回去了、锁文件却停在新版本上。
    let lock_path = profile.join("pnpm-lock.yaml");
    let lock_backup = if lock_path.exists() {
        fs::read(&lock_path).ok()
    } else {
        None
    };
    let lock_existed = lock_backup.is_some();

    if has_pnpm {
        let mut args = vec!["install"];
        if lock_existed {
            args.push("--frozen-lockfile");
        }
        emit(
            "phase",
            "",
            format!("pnpm {}", args.join(" ")),
            0.3,
            "install",
        );
        let (mut success, mut lines) = run_lines_controlled(&pnpm, &args, Some(profile), control);
        for line in lines.iter().take(200) {
            if !line.trim().is_empty() {
                emit("log", "", line.clone(), 0.4, "install");
            }
        }

        // 取消后不再重试：重试会立刻又拉起一个 pnpm，用户等的就是它停下。
        if control.cancelled() {
            install_error = Some(cancel_message.clone());
        } else if !success && lock_existed && looks_like_lockfile_mismatch(&lines) {
            // 预期内的不一致：放宽一次，但把"不再受锁文件约束"说出来。
            emit(
                "phase",
                "",
                "pnpm-lock.yaml 与 package.json 不一致，改为允许更新锁文件重试；本次安装不再受锁文件约束".into(),
                0.5,
                "install",
            );
            let (retry_ok, retry_lines) =
                run_lines_controlled(&pnpm, &["install"], Some(profile), control);
            for line in retry_lines.iter().take(200) {
                if !line.trim().is_empty() {
                    emit("log", "", line.clone(), 0.55, "install");
                }
            }
            success = retry_ok;
            lines = retry_lines;
        } else if !success && looks_like_network_failure(&lines) {
            // 镜像源抖一下很常见：先重试同一命令，别直接放宽锁文件。
            emit(
                "phase",
                "",
                "下载中断（网络），3 秒后重试一次".into(),
                0.52,
                "install",
            );
            std::thread::sleep(Duration::from_secs(3));
            let (retry_ok, retry_lines) =
                run_lines_controlled(&pnpm, &args, Some(profile), control);
            for line in retry_lines.iter().take(200) {
                if !line.trim().is_empty() {
                    emit("log", "", line.clone(), 0.55, "install");
                }
            }
            success = retry_ok;
            lines = retry_lines;
        }

        if !success && !control.cancelled() {
            if looks_like_network_failure(&lines) {
                install_error = Some(
                    "pnpm 下载失败（网络中断，常见于镜像源 ECONNRESET）；可换源或稍后重试".into(),
                );
            } else if looks_like_lockfile_mismatch(&lines) {
                install_error =
                    Some("pnpm 认为锁文件与 package.json 不一致，且放宽后仍失败".into());
            } else {
                install_error = Some(format!("pnpm 安装失败：{}", tail_lines(&lines, 3)));
            }
        }
        installed_ok = success && !control.cancelled();
    } else {
        emit(
            "log",
            "",
            "未找到 pnpm，只改写了 package.json".into(),
            0.5,
            "install",
        );
    }

    // 5. 校验
    // 取消后不跑校验：版本必然还没到目标，查一遍只会多拖一次进程启动。
    let cancelled = control.cancelled();
    let mut failed = Vec::new();
    let mut verified = Vec::new();
    if cancelled {
        emit("log", "", cancel_message.clone(), 0.62, "install");
        failed.push(cancel_message.clone());
    } else {
        emit("phase", "", "校验安装结果".into(), 0.7, "verify");
        let after = build_inventory(profile, &settings)?;
        for name in &outdated {
            let row = after.rows.iter().find(|row| &row.name == name);
            match row {
                Some(row)
                    if row.installed == target_version(row)
                        || row.source == PluginSourceKind::Git =>
                {
                    verified.push(name.clone());
                    emit(
                        "log",
                        name,
                        format!("{} → {}", row.installed, target_version(row)),
                        0.75,
                        "verify",
                    );
                }
                Some(row) => failed.push(format!(
                    "{} 安装后版本仍是 {}（目标 {}）",
                    name,
                    row.installed,
                    target_version(row)
                )),
                None => failed.push(format!("{name} 不在安装后的清单里")),
            }
        }
        if let Some(reason) = &install_error {
            if !installed_ok {
                failed.insert(0, reason.clone());
            }
        }
        if !installed_ok && failed.is_empty() {
            failed.push("pnpm 安装返回失败".into());
        }
    }

    // 6. 自动回退失败的插件
    if !failed.is_empty() && settings.auto_snapshot {
        if let Ok(original_json) = serde_json::from_str::<serde_json::Value>(&original) {
            if let Some(original_deps) = original_json.get("dependencies") {
                if let Some(deps) = manifest
                    .get_mut("dependencies")
                    .and_then(|value| value.as_object_mut())
                {
                    for name in &outdated {
                        let old = original_deps
                            .get(name)
                            .and_then(|value| value.as_str())
                            .map(str::to_string);
                        match old {
                            Some(value) => {
                                deps.insert(name.clone(), serde_json::Value::String(value));
                            }
                            None => {
                                deps.remove(name);
                            }
                        }
                    }
                }
                let _ = crate::atomic_file::write(
                    &manifest_path,
                    serde_json::to_string_pretty(&manifest)
                        .unwrap_or_default()
                        .as_bytes(),
                );
                // 锁文件跟着 manifest 一起退回去，否则两边对不上，下次安装又要放宽。
                if let Some(bytes) = &lock_backup {
                    if let Err(error) = crate::atomic_file::write(&lock_path, bytes) {
                        emit(
                            "log",
                            "",
                            format!("锁文件还原失败：{error}"),
                            0.86,
                            "rollback",
                        );
                    }
                } else if lock_path.exists() {
                    // 原来没有锁文件，是这次安装新建的：回退后也撤掉。
                    let _ = fs::remove_file(&lock_path);
                }
                emit(
                    "log",
                    "",
                    "已回退 package.json 里的失败项并还原锁文件，其余成功项保留".into(),
                    0.85,
                    "rollback",
                );
            }
        }
    }

    // 7. 拉起 daemon 并健康校验
    if settings.verify_runtime {
        for process in &processes {
            if !process.self_restart {
                continue;
            }
            emit(
                "phase",
                &process.name,
                format!("拉起 {}", process.name),
                0.9,
                "restart",
            );
            match start_daemon(profile, &process.name, process.port) {
                Ok(()) => emit(
                    "log",
                    &process.name,
                    format!("{} 已重新监听 {} 端口", process.name, process.port),
                    0.92,
                    "restart",
                ),
                Err(reason) => failed.push(format!("{} 拉起失败：{reason}", process.name)),
            }
        }
    }

    let ok = failed.is_empty();
    let message = if cancelled {
        cancel_message.clone()
    } else if ok {
        format!("{} 个插件已更新并通过校验", verified.len())
    } else {
        failed.join("；")
    };
    steps.extend(failed.iter().cloned());
    Ok(PluginRunDto {
        ok,
        cancelled,
        strategy: if has_pnpm {
            "pnpm".into()
        } else {
            "manifest".into()
        },
        message,
        steps,
        snapshot,
    })
}

/// 用户显式选定目标版本时的预演条目：选定优先于自动判定，
/// 即便该版本还在冷却期也照装，冲突交给 pnpm 报错。
fn chosen_change(row: &PluginRowDto, target: &str) -> Result<PluginChangeDto, String> {
    if matches!(row.source, PluginSourceKind::Git | PluginSourceKind::Local) {
        return Err(format!("{} 不支持指定版本", row.name));
    }
    if target == row.installed {
        return Err(format!("{} 已是 {}", row.name, target));
    }
    Ok(PluginChangeDto {
        name: row.name.clone(),
        current: row.installed.clone(),
        target: target.to_string(),
        scope: "manifest".into(),
        from: row.version_spec.clone(),
        to: target.to_string(),
        reason: if row.state == PluginUpdateState::Outdated {
            "可更新".into()
        } else {
            "指定版本".into()
        },
    })
}

fn plan_changes(targets: &[&PluginRowDto], outdated: &[String]) -> Vec<PluginChangeDto> {
    targets
        .iter()
        .filter(|row| outdated.iter().any(|name| name == &row.name))
        .map(|row| PluginChangeDto {
            name: row.name.clone(),
            current: row.installed.clone(),
            target: row.latest.clone(),
            scope: "manifest".into(),
            from: row.version_spec.clone(),
            to: row.latest.clone(),
            reason: String::new(),
        })
        .collect()
}

fn daemon_script(profile: &Path, name: &str) -> Option<PathBuf> {
    let dir = package_dir(profile, name)?;
    let script = dir.join("scripts").join("open-artifact.mjs");
    if script.exists() {
        Some(script)
    } else {
        None
    }
}

fn node_bin() -> String {
    node_path().unwrap_or_else(|| "node".to_string())
}

fn stop_daemon(profile: &Path, name: &str) {
    if let Some(script) = daemon_script(profile, name) {
        let _ = run_lines_timed(
            &node_bin(),
            &[script.to_string_lossy().as_ref(), "daemon", "stop"],
            Some(profile),
            DAEMON_TIMEOUT,
        );
    }
}

/// 停止 daemon 并等端口真正释放。
///
/// Windows 上旧进程还持有 node_modules 里的文件时，pnpm 覆盖会失败（EPERM/EBUSY），
/// 甚至留下装到一半的目录。所以"发了停止命令"不等于"停干净了"，这里要看到端口空出来。
fn stop_daemon_and_wait(profile: &Path, name: &str, port: u16) -> bool {
    stop_daemon(profile, name);
    if port == 0 {
        return true;
    }
    for _ in 0..24 {
        if port_listener(port).is_none() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    port_listener(port).is_none()
}

/// 拉起 daemon：失败时把 pnpm/node 的实际输出带回去，而不是只说"失败"。
///
/// 两次尝试之间等一会儿：刚停掉的 daemon 有时还没退出干净，
/// 立刻 ensure 会看到旧的 pid 文件或抢不到端口。
fn start_daemon(profile: &Path, name: &str, port: u16) -> Result<(), String> {
    let Some(script) = daemon_script(profile, name) else {
        return Err(format!(
            "{name} 里没有 scripts/open-artifact.mjs，无法拉起 daemon；请手动启动它"
        ));
    };
    let script = script.to_string_lossy().to_string();
    let mut last = String::from("未知原因");

    for attempt in 0..2 {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(1500));
        }
        let (ok, lines) = run_lines_timed(
            &node_bin(),
            &[&script, "daemon", "ensure"],
            Some(profile),
            DAEMON_TIMEOUT,
        );
        if !ok {
            last = tail_lines(&lines, 4);
            continue;
        }
        if port == 0 {
            return Ok(());
        }
        // 端口最多等 20 秒重新接受连接
        let mut up = false;
        for _ in 0..40 {
            if port_accepts(port) {
                up = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        if up {
            return Ok(());
        }
        last = format!("{name} 已执行 ensure，但 {port} 端口 20 秒内没有接受连接");
    }
    Err(last)
}

/// 取最后几行输出，用来说明失败原因。
fn tail_lines(lines: &[String], n: usize) -> String {
    let mut picked = lines
        .iter()
        .filter(|line| !line.trim().is_empty())
        .rev()
        .take(n)
        .cloned()
        .collect::<Vec<_>>();
    picked.reverse();
    if picked.is_empty() {
        "没有输出".into()
    } else {
        picked.join(" / ")
    }
}

/// 锁文件与 manifest 不一致：只有这一种情况值得放宽 --frozen-lockfile。
fn looks_like_lockfile_mismatch(lines: &[String]) -> bool {
    lines.iter().any(|line| {
        line.contains("ERR_PNPM_OUTDATED_LOCKFILE")
            || line.contains("frozen-lockfile")
            || line.contains("specifiers in the lockfile")
    })
}

/// 网络类失败：重试同一命令可能有救，放宽锁文件则毫无帮助。
fn looks_like_network_failure(lines: &[String]) -> bool {
    const NEEDLES: [&str; 7] = [
        "ECONNRESET",
        "ETIMEDOUT",
        "ECONNREFUSED",
        "EAI_AGAIN",
        "ENOTFOUND",
        "fetch failed",
        "socket hang up",
    ];
    lines
        .iter()
        .any(|line| NEEDLES.iter().any(|needle| line.contains(needle)))
}

/// 端口是否已接受连接：纯 TCP 探测，不启动任何进程。
fn port_accepts(port: u16) -> bool {
    use std::net::{TcpStream, ToSocketAddrs};
    let Ok(mut addrs) = ("127.0.0.1", port).to_socket_addrs() else {
        return false;
    };
    let Some(addr) = addrs.next() else {
        return false;
    };
    TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(800)).is_ok()
}

#[cfg(test)]
mod chosen_tests {
    use super::*;

    fn row(
        source: PluginSourceKind,
        state: PluginUpdateState,
        installed: &str,
        latest: &str,
    ) -> PluginRowDto {
        PluginRowDto {
            name: "dsh-open-artifact".into(),
            version_spec: "0.19.1".into(),
            installed: installed.into(),
            latest: latest.into(),
            source,
            state,
            registry: "https://registry.example/".into(),
            isolation_hours: 72.0,
            published_at: "2026-11-30T00:00:00Z".into(),
            note: String::new(),
        }
    }

    #[test]
    fn explicit_target_overrides_quarantine() {
        // 冷却期里的版本，用户主动选了就照装，而不是被自动判定跳过。
        let entry = row(
            PluginSourceKind::Npm,
            PluginUpdateState::Quarantined,
            "0.19.1",
            "0.19.3",
        );
        let change = chosen_change(&entry, "0.19.3").expect("should plan");
        assert_eq!(change.target, "0.19.3");
        assert_eq!(change.reason, "指定版本");
    }

    #[test]
    fn explicit_target_matching_installed_is_skipped() {
        let entry = row(
            PluginSourceKind::Npm,
            PluginUpdateState::Current,
            "0.19.1",
            "0.19.1",
        );
        let err = chosen_change(&entry, "0.19.1").expect_err("already installed");
        assert!(err.contains("已是"), "{err}");
    }

    #[test]
    fn git_and_local_reject_explicit_target() {
        for source in [PluginSourceKind::Git, PluginSourceKind::Local] {
            let entry = row(source, PluginUpdateState::Local, "0.1.0", "0.2.0");
            let err = chosen_change(&entry, "0.2.0").expect_err("unsupported");
            assert!(err.contains("不支持指定版本"), "{err}");
        }
    }
}

#[cfg(test)]
mod install_tests {
    use super::*;

    fn lines(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| item.to_string()).collect()
    }

    #[test]
    fn lockfile_mismatch_is_recognised() {
        let output = lines(&[
            " ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with \"frozen-lockfile\"",
            "specifiers in the lockfile don't match specifiers in package.json",
        ]);
        assert!(looks_like_lockfile_mismatch(&output));
        assert!(!looks_like_network_failure(&output));
    }

    #[test]
    fn network_failure_is_not_treated_as_lockfile_mismatch() {
        let output = lines(&[
            " WARN  GET https://registry.npmmirror.com/dsh-mnemon/-/dsh-mnemon-0.5.60.tgz error (ECONNRESET)",
            " ERROR  fetch failed",
        ]);
        assert!(looks_like_network_failure(&output));
        // 网络问题放宽锁文件没有意义，必须区分开。
        assert!(!looks_like_lockfile_mismatch(&output));
    }

    #[test]
    fn unrelated_failure_triggers_no_retry() {
        let output = lines(&[" ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND  No package.json found"]);
        assert!(!looks_like_lockfile_mismatch(&output));
        assert!(!looks_like_network_failure(&output));
    }

    #[test]
    fn tail_lines_keeps_the_last_useful_output() {
        let output = lines(&["a", "", "b", "c", "d", "e"]);
        assert_eq!(tail_lines(&output, 2), "d / e");
        assert_eq!(tail_lines(&[], 3), "没有输出");
    }
}

#[cfg(test)]
mod confirm_tests {
    use super::*;

    fn row(name: &str, state: PluginUpdateState) -> PluginRowDto {
        PluginRowDto {
            name: name.into(),
            version_spec: "0.1.0".into(),
            installed: "0.1.0".into(),
            latest: if state == PluginUpdateState::Outdated {
                "0.2.0"
            } else {
                "0.1.0"
            }
            .into(),
            source: PluginSourceKind::Npm,
            state,
            registry: "https://registry.example/".into(),
            isolation_hours: 0.0,
            published_at: "2026-11-30T00:00:00Z".into(),
            note: String::new(),
        }
    }

    fn inventory() -> Vec<PluginRowDto> {
        vec![
            row("dsh-mnemon", PluginUpdateState::Outdated),
            row("dsh-open-artifact", PluginUpdateState::Outdated),
            row("dsh-context", PluginUpdateState::Current),
        ]
    }

    #[test]
    fn selection_order_does_not_change_the_token_subject() {
        // 取消再勾选、在详情里追加目标版本都会改变 Set 的插入顺序：
        // 两种顺序必须规范化成同一份列表，令牌才能与 apply 校验的主题一致。
        let inserted_one_way = canonical_selection(
            &inventory(),
            &[" dsh-open-artifact".into(), "dsh-mnemon".into()],
        )
        .expect("canonical");
        let inserted_another_way = canonical_selection(
            &inventory(),
            &[
                "dsh-mnemon".into(),
                "dsh-open-artifact".into(),
                " dsh-open-artifact ".into(),
            ],
        )
        .expect("canonical");
        assert_eq!(
            inserted_one_way,
            vec!["dsh-mnemon".to_string(), "dsh-open-artifact".to_string()]
        );
        assert_eq!(inserted_one_way, inserted_another_way);
        assert_eq!(
            subject("C:/profile", &inserted_one_way),
            subject("C:/profile", &inserted_another_way)
        );
    }

    #[test]
    fn blank_selection_expands_to_every_outdated_plugin() {
        // 空列表只在这里定义一次语义：全部可更新项，排序去重。
        let expanded =
            canonical_selection(&inventory(), &["".into(), "   ".into()]).expect("expand");
        assert_eq!(
            expanded,
            vec!["dsh-mnemon".to_string(), "dsh-open-artifact".to_string()]
        );
        assert_eq!(
            canonical_selection(&inventory(), &[]).expect("expand"),
            expanded
        );
    }

    #[test]
    fn unknown_plugin_is_rejected_before_a_token_is_issued() {
        let err = canonical_selection(&inventory(), &["dsh-missing".into()]).expect_err("unknown");
        assert!(err.contains("dsh-missing"), "{err}");
    }

    #[test]
    fn nothing_to_install_is_reported_once() {
        let current = vec![row("dsh-context", PluginUpdateState::Current)];
        let err = canonical_selection(&current, &[]).expect_err("nothing outdated");
        assert!(err.contains("没有需要安装的更新"), "{err}");
    }

    #[test]
    fn token_only_accepts_the_canonical_order() {
        let names = canonical_selection(
            &inventory(),
            &["dsh-open-artifact".into(), "dsh-mnemon".into()],
        )
        .expect("canonical");
        let token = confirm_token("apply", &subject("C:/profile", &names));
        assert!(check_confirm("apply", &subject("C:/profile", &names), &token).is_ok());
        // 未规范化的顺序（旧前端直接 Array.from(selected) 的形态）必须对不上。
        assert!(check_confirm(
            "apply",
            &subject(
                "C:/profile",
                &["dsh-open-artifact".into(), "dsh-mnemon".into()]
            ),
            &token
        )
        .is_err());
    }
}

#[cfg(test)]
mod live_smoke {
    use super::*;

    /// 只有当本机存在 DSH profile 时才跑；用于验证清单/预演对真实数据的判断。
    #[test]
    #[ignore]
    fn real_profile_inventory_and_plan() {
        let profile = resolve_profile(None).expect("profile");
        let settings = load_settings();
        let inventory = build_inventory(&profile, &settings).expect("inventory");
        for row in &inventory.rows {
            println!(
                "{:<38} {:>10} -> {:>10}  {:?}  {:?}  {}",
                row.name, row.installed, row.latest, row.state, row.source, row.note
            );
        }
        let plan = build_plan(
            &profile,
            &PlanRequestDto {
                profile: profile.to_string_lossy().to_string(),
                plugins: vec![],
                targets: std::collections::BTreeMap::new(),
                include_nested: true,
                safe_mode: settings.safe_mode,
                allow_prerelease: settings.allow_prerelease,
                min_release_age_hours: settings.min_release_age_hours,
                stop_runtime: true,
            },
        )
        .expect("plan");
        println!(
            "strategy={} changes={:?}",
            plan.strategy,
            plan.changes
                .iter()
                .map(|c| c.name.clone())
                .collect::<Vec<_>>()
        );
        println!(
            "processes={:?}",
            plan.processes
                .iter()
                .map(|p| (p.name.clone(), p.pid))
                .collect::<Vec<_>>()
        );
        println!("warnings={:?}", plan.warnings);
        println!("skipped={:?}", plan.skipped);
    }
}

#[cfg(test)]
mod path_tests {
    use super::pathutil;

    /// 解析工具路径只走文件系统，不启动 where.exe（那会闪控制台）。
    #[test]
    fn resolves_tool_paths_without_shelling_out() {
        for name in ["node", "pnpm", "git"] {
            if let Some(path) = pathutil::executable_display(name) {
                let resolved = std::path::Path::new(&path);
                assert!(
                    resolved.is_absolute(),
                    "{name} 解析结果不是绝对路径：{path}"
                );
                assert!(resolved.exists(), "{name} 解析到了一个不存在的路径：{path}");
            }
        }
    }
}

#[cfg(test)]
mod window_visibility {
    use std::process::Stdio;

    /// 页面里剩下的唯一子进程是 pnpm（git 只对 git 跟踪的插件才会调用，安装 daemon 才跑 node）。
    /// 这里验证：通过 spawn::hidden_command 启动 pnpm 时，不会再留下一个常驻的 conhost。
    ///
    /// 这条断言看的是全机 conhost 增量，注册表一慢就会挂住或误报，所以先给命令加超时：
    /// 拿不到结果就跳过，而不是让整个测试进程等网络。
    #[cfg(windows)]
    #[test]
    fn pnpm_shim_leaves_no_console_host() {
        let pnpm = match super::pnpm_path() {
            Some(path) => path,
            None => return,
        };
        if !super::spawn::is_batch(&pnpm) {
            return;
        }
        let run = || {
            let mut command = super::spawn::hidden_command(&pnpm);
            command
                .args(["view", "dsh-open-artifact", "dist-tags", "--json"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            crate::process::run(&mut command, std::time::Duration::from_secs(60))
        };
        // 预热：第一次启动可能带出一次性的解释器宿主。
        let _ = run();
        std::thread::sleep(std::time::Duration::from_millis(800));
        let before = conhost_pids();
        let Ok(output) = run() else {
            // 网络或 registry 不可用：这条测试证明不了 conhost 行为，跳过而不是误报。
            return;
        };
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        std::thread::sleep(std::time::Duration::from_millis(800));
        let after = conhost_pids();
        let leaked = after.difference(&before).count();
        assert_eq!(
            leaked,
            0,
            "leftover console hosts: {:?}",
            after.difference(&before)
        );
    }

    /// 进入页面会调用 inventory + plan；这两个调用不应该留下 conhost（也就是不闪窗口）。
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn page_load_leaves_no_console_host() {
        let profile = match super::resolve_profile(None) {
            Ok(profile) => profile,
            Err(_) => return,
        };
        let settings = super::load_settings();
        let _ = super::inventory::build_inventory(&profile, &settings);
        // 预热一次，排除首次解释器启动的一次性宿主。
        let _ = super::inventory::build_inventory(&profile, &settings);
        std::thread::sleep(std::time::Duration::from_millis(800));
        let before = conhost_pids();
        let _ = super::inventory::build_inventory(&profile, &settings);
        std::thread::sleep(std::time::Duration::from_millis(800));
        let after = conhost_pids();
        let leaked = after.difference(&before).count();
        assert_eq!(
            leaked,
            0,
            "page load spawned a console: {:?}",
            after.difference(&before)
        );
    }

    #[cfg(windows)]
    fn conhost_pids() -> std::collections::HashSet<u32> {
        use windows::Win32::Foundation::{CloseHandle, MAX_PATH};
        use windows::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        };
        let mut result = std::collections::HashSet::new();
        unsafe {
            let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return result;
            };
            let mut entry = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            let mut current = Process32FirstW(snapshot, &mut entry).is_ok();
            while current {
                let name_length = entry
                    .szExeFile
                    .iter()
                    .position(|c| *c == 0)
                    .unwrap_or(MAX_PATH as usize);
                let name = String::from_utf16_lossy(&entry.szExeFile[..name_length]);
                if name.eq_ignore_ascii_case("conhost.exe") {
                    result.insert(entry.th32ProcessID);
                }
                current = Process32NextW(snapshot, &mut entry).is_ok();
            }
            let _ = CloseHandle(snapshot);
        }
        result
    }
}

#[cfg(test)]
mod run_control_tests {
    use super::*;

    // 一个测试覆盖注册表全生命周期：并行跑两个测试会互相看到同一个 ACTIVE_RUN。
    #[test]
    fn only_one_run_at_a_time_and_cancel_reaches_the_active_flag() {
        assert!(!cancel_active_run(), "空闲时取消应返回 false");
        let first = RunControl::new();
        let guard = begin_run(&first).expect("第一次运行应能登记");
        assert!(
            begin_run(&RunControl::new()).is_err(),
            "同一时刻只允许一个安装或回滚"
        );
        assert!(!first.cancelled());
        assert!(cancel_active_run());
        assert!(first.cancelled(), "取消必须落到正在跑的那一个标志上");
        drop(guard);

        // 结束后能再跑，且新的标志不会被上一次的取消带偏。
        let second = RunControl::new();
        let guard = begin_run(&second).expect("结束后应能重新登记");
        assert!(!second.cancelled());
        drop(guard);
        assert!(!cancel_active_run());
    }
}
