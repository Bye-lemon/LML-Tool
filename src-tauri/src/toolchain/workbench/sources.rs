//! Preview, apply and restore source configuration changes as guarded transactions.
mod download;
mod formats;
mod inspection;
pub use download::{test_download, validated_url};
use formats::{configured_value, rewrite};
pub use inspection::scan;

use super::dto::*;
use super::inventory::base_dir;
use super::{now_ms, redact, token};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const LIMIT: u64 = 1024 * 1024;
const TTL: Duration = Duration::from_secs(300);

struct SourceSpec {
    id: &'static str,
    label: &'static str,
    ecosystem: &'static str,
    /// 该工具用环境变量指定源的变量名；只认自己配置文件时为空。
    env: Option<&'static str>,
    default: &'static str,
}
const SOURCES: &[SourceSpec] = &[
    SourceSpec {
        id: "npm",
        label: "npm / pnpm Registry",
        ecosystem: "javascript",
        env: Some("NPM_CONFIG_REGISTRY"),
        default: "https://registry.npmjs.org/",
    },
    SourceSpec {
        id: "bun",
        label: "Bun Registry",
        ecosystem: "javascript",
        env: Some("BUN_CONFIG_REGISTRY"),
        default: "https://registry.npmjs.org/",
    },
    SourceSpec {
        id: "nvm",
        label: "Node 版本下载（nvm-windows）",
        ecosystem: "javascript",
        env: None,
        default: "https://nodejs.org/dist",
    },
    SourceSpec {
        id: "corepack",
        label: "Corepack 包管理器下载",
        ecosystem: "javascript",
        env: Some("COREPACK_NPM_REGISTRY"),
        default: "https://registry.npmjs.org",
    },
    SourceSpec {
        id: "pip",
        label: "pip 包索引",
        ecosystem: "python",
        env: Some("PIP_INDEX_URL"),
        default: "https://pypi.org/simple/",
    },
    SourceSpec {
        id: "uv",
        label: "uv 默认索引",
        ecosystem: "python",
        env: Some("UV_DEFAULT_INDEX"),
        default: "https://pypi.org/simple/",
    },
    SourceSpec {
        id: "rustup",
        label: "Rust 工具链下载",
        ecosystem: "rust",
        env: Some("RUSTUP_DIST_SERVER"),
        default: "https://static.rust-lang.org",
    },
    SourceSpec {
        id: "cargo",
        label: "Cargo crates.io 索引",
        ecosystem: "rust",
        env: Some("CARGO_REGISTRIES_CRATES_IO_INDEX"),
        default: "sparse+https://index.crates.io/",
    },
    SourceSpec {
        id: "go",
        label: "Go 模块代理",
        ecosystem: "go",
        env: Some("GOPROXY"),
        default: "https://proxy.golang.org,direct",
    },
];

fn source(id: &str) -> Result<&'static SourceSpec, String> {
    SOURCES
        .iter()
        .find(|s| s.id == id)
        .ok_or_else(|| "不支持的软件源".into())
}
pub(crate) fn scene_env_name(id: &str) -> Result<&'static str, String> {
    source(id)?
        .env
        .ok_or_else(|| "该软件源只读自己的配置文件，没有用户环境变量层".into())
}
/// nvm-windows 的根目录：优先 NVM_HOME，其次 PATH 中 nvm.exe 所在目录。
fn nvm_root() -> Result<PathBuf, String> {
    if let Some(root) = std::env::vars_os()
        .find(|(key, _)| key.to_string_lossy().eq_ignore_ascii_case("NVM_HOME"))
        .map(|(_, value)| PathBuf::from(value))
        .filter(|path| path.is_dir())
    {
        return Ok(root);
    }
    super::inventory::resolve("nvm")
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .ok_or_else(|| "未找到 nvm 安装目录；请确认 NVM_HOME 或 PATH 中的 nvm.exe".into())
}
fn user_file(id: &str) -> Result<PathBuf, String> {
    let home = base_dir();
    let appdata = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("AppData/Roaming"));
    Ok(match id {
        "npm" => std::env::var_os("NPM_CONFIG_USERCONFIG")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".npmrc")),
        "bun" => home.join(".bunfig.toml"),
        "pip" => appdata.join("pip/pip.ini"),
        "uv" => appdata.join("uv/uv.toml"),
        "nvm" => nvm_root()?.join("settings.txt"),
        "cargo" => std::env::var_os("CARGO_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".cargo"))
            .join("config.toml"),
        _ => return Err("该源使用用户环境变量配置".into()),
    })
}
fn read_file(path: &Path) -> Result<Option<String>, String> {
    match std::fs::metadata(path) {
        Ok(metadata) if metadata.len() > LIMIT => {
            Err(format!("配置文件超过 1 MiB：{}", path.display()))
        }
        Ok(_) => std::fs::read_to_string(path)
            .map(Some)
            .map_err(|e| format!("无法读取 {}：{e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法检查 {}：{e}", path.display())),
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Backup {
    public: WorkbenchConfigBackup,
    scope: String,
    before: Option<String>,
    after: Option<String>,
}
struct Pending {
    public: WorkbenchConfigPlan,
    backup: Backup,
    created: Instant,
    restore_id: Option<String>,
}
fn plans() -> &'static Mutex<HashMap<String, Pending>> {
    static PLANS: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
    PLANS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn backup_dir() -> PathBuf {
    crate::paths::config_dir().join("development-backups")
}
fn target(id: &str, scope: &str) -> Result<String, String> {
    let spec = source(id)?;
    match scope {
        "env" => spec
            .env
            .map(str::to_string)
            .ok_or_else(|| "该软件源没有用户环境变量层，请只写入它自己的配置文件".into()),
        "file" => {
            let path = user_file(id)?;
            if !path.is_absolute() {
                return Err("用户配置路径不是绝对路径，拒绝写入".into());
            }
            Ok(path.display().to_string())
        }
        _ => Err("请选择文件或用户环境变量中的一层".into()),
    }
}
fn current(target: &str, scope: &str) -> Result<Option<String>, String> {
    if scope == "env" {
        Ok(crate::env::read_user_env(target))
    } else {
        read_file(Path::new(target))
    }
}

pub(crate) fn validate_source_value(id: &str, value: &str) -> Result<String, String> {
    source(id)?;
    let value = value.trim();
    if value.len() > 8192 || value.chars().any(char::is_control) {
        return Err("软件源地址过长或包含控制字符".into());
    }
    let clean = if id == "go" {
        let parts: Vec<_> = value.split(',').map(str::trim).collect();
        if parts.is_empty() || parts.len() > 4 {
            return Err("Go 代理最多包含四个逗号分隔地址或 direct/off".into());
        }
        for part in &parts {
            if !["direct", "off"].contains(part) {
                validated_url(part)?;
            }
        }
        parts.join(",")
    } else if id == "cargo" && value.starts_with("sparse+") {
        format!("sparse+{}", validated_url(&value[7..])?)
    } else {
        validated_url(value.trim())?
    };
    Ok(clean)
}

/// 单层计划：只做比价与重写，不登记预览状态，供单层与多层预览共用。
fn build_plan(id: &str, scope: &str, value: &str) -> Result<(WorkbenchConfigPlan, Backup), String> {
    let spec = source(id)?;
    let clean = validate_source_value(id, value)?;
    let destination = target(id, scope)?;
    let before = current(&destination, scope)?;
    if id == "nvm" && scope == "file" && before.is_none() {
        return Err(
            "nvm 的 settings.txt 不存在；先运行一次 nvm 命令让它生成默认配置，再回来修改".into(),
        );
    }
    let after = if scope == "env" {
        clean.clone()
    } else {
        rewrite(id, before.as_deref().unwrap_or(""), &clean)?
    };
    let mut impact = vec![format!("仅修改{}：{destination}", if scope == "env" { "Windows 用户环境变量 HKCU" } else { "用户配置文件" }), "执行前备份原值；文件备份可能包含原配置中的凭据，保存在本机 .lml-tool/development-backups。".into()];
    if scope == "env" {
        impact.push("仅写入持久化用户环境；已打开终端和当前应用进程不会同步更新。新进程仍可能继承父进程的旧环境。".into());
        impact.push(
            "若该变量由「环境变量」页的 Profile 管理，下次套用 Profile 会覆盖这里的值。".into(),
        );
    } else if let Some(env) = spec.env {
        impact.push(format!(
            "不会修改项目文件或 {}。更高优先级配置仍可能覆盖本次修改。",
            env
        ));
    } else {
        impact.push(
            "nvm 只读取这一处配置；改动对之后启动的 nvm 命令生效，已打开的终端不受影响。".into(),
        );
        impact.push(
            "settings.txt 在 nvm 安装目录；写入失败时请用管理员终端执行 nvm node_mirror。".into(),
        );
    }
    let before_display = if scope == "env" {
        before.as_deref().map(redact)
    } else {
        configured_value(id, before.as_deref().unwrap_or(""))
            .ok()
            .flatten()
            .map(|v| redact(&v))
    }
    .unwrap_or_else(|| "未设置".into());
    let public = WorkbenchConfigPlan {
        token: token(),
        source: id.to_string(),
        target: destination.clone(),
        before: before_display,
        after: redact(&clean),
        impact,
        expires_at_ms: now_ms() + TTL.as_millis() as u64,
    };
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: id.to_string(),
            target: destination,
            created_at_ms: now_ms(),
            restored: false,
        },
        scope: scope.to_string(),
        before,
        after: Some(after),
    };
    Ok((public, backup))
}

pub fn preview_config(
    id: String,
    scope: String,
    value: String,
) -> Result<WorkbenchConfigPlan, String> {
    if scope == "both" {
        return Err("同时写入两层请使用按层预览".into());
    }
    let (public, backup) = build_plan(&id, &scope, &value)?;
    store_plan(Pending {
        public: public.clone(),
        backup,
        created: Instant::now(),
        restore_id: None,
    })?;
    Ok(public)
}

struct Group {
    backups: Vec<Backup>,
    created: Instant,
}
fn groups() -> &'static Mutex<HashMap<String, Group>> {
    static GROUPS: OnceLock<Mutex<HashMap<String, Group>>> = OnceLock::new();
    GROUPS.get_or_init(Default::default)
}

/// 多层预览；层的顺序固定为用户配置文件在前、用户环境变量在后。
pub fn preview_config_layers(
    id: String,
    layers: Vec<String>,
    value: String,
) -> Result<WorkbenchSourceLayersPlan, String> {
    let mut scopes: Vec<String> = Vec::new();
    for scope in layers {
        if !["env", "file"].contains(&scope.as_str()) {
            return Err("请选择用户配置文件或用户环境变量".into());
        }
        if scopes.contains(&scope) {
            return Err("写入层重复".into());
        }
        scopes.push(scope);
    }
    if scopes.is_empty() {
        return Err("请选择至少一个写入层".into());
    }
    scopes.sort_by_key(|scope| scope != "file");
    let mut preview = Vec::new();
    let mut backups = Vec::new();
    let mut impact: Vec<String> = Vec::new();
    for scope in &scopes {
        let (plan, backup) = build_plan(&id, scope, &value)?;
        preview.push(WorkbenchSourceLayer {
            scope: scope.clone(),
            target: plan.target.clone(),
            before: plan.before.clone(),
            after: plan.after.clone(),
        });
        for line in plan.impact {
            if !impact.contains(&line) {
                impact.push(line);
            }
        }
        backups.push(backup);
    }
    let token = token();
    let mut cache = groups().lock().map_err(|_| "配置预览状态不可用")?;
    cache.retain(|_, group| group.created.elapsed() < TTL);
    if cache.len() >= 32 {
        return Err("配置预览过多，请稍后重试".into());
    }
    cache.insert(
        token.clone(),
        Group {
            backups,
            created: Instant::now(),
        },
    );
    Ok(WorkbenchSourceLayersPlan {
        token,
        source: id,
        value: redact(&value),
        layers: preview,
        impact,
        expires_at_ms: now_ms() + TTL.as_millis() as u64,
    })
}

/// 回滚写回原值，并保留一条 restored 备份记录回滚前的内容。
fn rollback_layer_to(backup: &Backup, root: &Path) -> Result<(), String> {
    if current(&backup.public.target, &backup.scope)? == backup.before {
        return Ok(());
    }
    let mut reverse = backup.clone();
    reverse.public.id = token();
    reverse.public.created_at_ms = now_ms();
    reverse.public.restored = true;
    reverse.before = backup.after.clone();
    reverse.after = backup.before.clone();
    persist_change(&reverse, &root.join(format!("{}.json", reverse.public.id)))
}
fn rollback_layer(backup: &Backup) -> Result<(), String> {
    rollback_layer_to(backup, &backup_dir())
}

fn restore_applied(error: &str, backups: &[Backup]) -> String {
    if backups.is_empty() {
        return error.to_string();
    }
    let mut failures = Vec::new();
    for backup in backups.iter().rev() {
        if let Err(restore) = rollback_layer(backup) {
            failures.push(format!("{}：{restore}", backup.public.target));
        }
    }
    if failures.is_empty() {
        format!("{error}；已恢复本次此前写入的层")
    } else {
        format!("{error}；恢复未完成：{}", failures.join("；"))
    }
}

pub fn apply_config_layers(token: String) -> Result<String, String> {
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    // 与单层写入共用计划锁，串行化比价、备份与写入。
    let _plans = plans().lock().map_err(|_| "配置预览状态不可用")?;
    let mut cache = groups().lock().map_err(|_| "配置预览状态不可用")?;
    let group = cache
        .remove(&token)
        .ok_or("预览不存在或已执行，请重新预览")?;
    if group.created.elapsed() >= TTL {
        return Err("配置预览已过期，请重新预览".into());
    }
    let mut applied = 0usize;
    for backup in &group.backups {
        if target(&backup.public.source, &backup.scope)? != backup.public.target {
            return Err(restore_applied(
                "配置路径已变化，请重新预览",
                &group.backups[..applied],
            ));
        }
        if let Err(error) = persist_change(backup, &backup_path(&backup.public.id)?) {
            return Err(restore_applied(&error, &group.backups[..=applied]));
        }
        applied += 1;
    }
    Ok(format!(
        "已写入 {applied} 层并回读确认，原值已有本机备份。是否被项目或进程配置覆盖，请重新扫描来源；下载可用性需单独测试。"
    ))
}
fn store_plan(pending: Pending) -> Result<(), String> {
    let mut plans = plans().lock().map_err(|_| "配置预览状态不可用")?;
    plans.retain(|_, plan| plan.created.elapsed() < TTL);
    if plans.len() >= 32 {
        return Err("配置预览过多，请稍后重试".into());
    }
    plans.insert(pending.public.token.clone(), pending);
    Ok(())
}
fn backup_path(id: &str) -> Result<PathBuf, String> {
    if id.len() != 32 || !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("无效的备份 ID".into());
    }
    Ok(backup_dir().join(format!("{id}.json")))
}
fn read_backup(id: &str) -> Result<Backup, String> {
    let path = backup_path(id)?;
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 16 * LIMIT {
        return Err("备份文件超过读取上限".into());
    }
    let body = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&body).map_err(|e| format!("备份无效：{e}"))
}
pub(crate) fn atomic_write(path: &Path, body: &[u8]) -> Result<(), String> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err("目标是符号链接，请手动编辑其真实目标，未替换链接".into());
    }
    let temp = path.with_file_name(format!(".lml-{}.tmp", token()));
    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| e.to_string())?;
        file.write_all(body)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        drop(file);
        std::fs::rename(&temp, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result
}
fn write_value(backup: &Backup) -> Result<(), String> {
    if backup.scope == "env" {
        crate::env::set_persisted_user_env(&backup.public.target, backup.after.as_deref())
    } else {
        let path = Path::new(&backup.public.target);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        // Restoring a previously absent file leaves an empty file, avoiding deletion.
        atomic_write(path, backup.after.as_deref().unwrap_or("").as_bytes())
    }
}
fn persist_change(backup: &Backup, backup_file: &Path) -> Result<(), String> {
    if current(&backup.public.target, &backup.scope)? != backup.before {
        return Err("配置在预览后发生变化，已取消写入，请重新预览".into());
    }
    atomic_write(
        backup_file,
        &serde_json::to_vec_pretty(backup).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("备份失败，未修改配置：{e}"))?;
    // Recheck after disk I/O to avoid overwriting edits made during backup.
    if current(&backup.public.target, &backup.scope)? != backup.before {
        return Err("备份过程中配置发生变化，未写入，请重新预览".into());
    }
    write_value(backup)?;
    let expected = if backup.scope == "file" && backup.after.is_none() {
        Some(String::new())
    } else {
        backup.after.clone()
    };
    if current(&backup.public.target, &backup.scope)? != expected {
        return Err("写入后的值与计划不一致，请检查配置；原值已有备份".into());
    }
    Ok(())
}
pub fn apply_config(plan_token: String) -> Result<String, String> {
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    // Hold one lock across compare/backup/write to serialize workbench changes.
    let mut plans = plans().lock().map_err(|_| "配置预览状态不可用")?;
    let pending = plans
        .remove(&plan_token)
        .ok_or("预览不存在或已执行，请重新预览")?;
    if pending.created.elapsed() >= TTL {
        return Err("配置预览已过期，请重新预览".into());
    }
    let backup = &pending.backup;
    if target(&backup.public.source, &backup.scope)? != backup.public.target {
        return Err("配置路径已变化，请重新预览".into());
    }
    persist_change(backup, &backup_path(&backup.public.id)?)?;
    if let Some(id) = pending.restore_id {
        let mut original = read_backup(&id)?;
        original.public.restored = true;
        atomic_write(
            &backup_path(&id)?,
            &serde_json::to_vec_pretty(&original).map_err(|e| e.to_string())?,
        )?;
    }
    Ok("配置已写入并回读确认，原值已有本机备份。是否被项目或进程配置覆盖，请重新扫描来源；下载可用性需单独测试。".into())
}

/// Scene file changes share the source editor's exact rewrite, backup and CAS.
/// Environment-layer selections are merged into the scene's native env step.
pub(crate) struct SceneSource {
    pub preview: WorkbenchConfigPlan,
    backup: Backup,
}
pub(crate) fn prepare_scene_file(id: &str, value: &str) -> Result<SceneSource, String> {
    let preview = preview_config(id.into(), "file".into(), value.into())?;
    let pending = plans()
        .lock()
        .map_err(|_| "软件源预览不可用")?
        .remove(&preview.token)
        .ok_or("软件源预览丢失")?;
    Ok(SceneSource {
        preview,
        backup: pending.backup,
    })
}
pub(crate) fn verify_scene_file(prepared: &SceneSource) -> Result<(), String> {
    if target(&prepared.backup.public.source, "file")? != prepared.backup.public.target
        || current(&prepared.backup.public.target, "file")? != prepared.backup.before
    {
        return Err("软件源文件或路径已变化，请重新预览".into());
    }
    Ok(())
}
pub(crate) fn apply_scene_file(prepared: &SceneSource) -> Result<String, String> {
    let _plans = plans().lock().map_err(|_| "软件源写入不可用")?;
    verify_scene_file(prepared)?;
    persist_change(&prepared.backup, &backup_path(&prepared.backup.public.id)?)?;
    Ok("软件源已写入并读回确认，原文件已有本机备份".into())
}
pub(crate) fn restore_scene_file(prepared: &SceneSource) -> Result<(), String> {
    let _plans = plans().lock().map_err(|_| "软件源恢复不可用")?;
    let actual = current(&prepared.backup.public.target, "file")?;
    if actual == prepared.backup.before {
        return Ok(());
    }
    if actual != prepared.backup.after {
        return Err("软件源文件出现后续修改，保留文件并停止覆盖；原值仍在备份中".into());
    }
    let mut restore = prepared.backup.clone();
    restore.public.id = token();
    restore.public.created_at_ms = now_ms();
    restore.before = actual;
    restore.after = prepared.backup.before.clone();
    persist_change(&restore, &backup_path(&restore.public.id)?)?;
    let mut original = read_backup(&prepared.backup.public.id)?;
    original.public.restored = true;
    atomic_write(
        &backup_path(&original.public.id)?,
        &serde_json::to_vec_pretty(&original).map_err(|e| e.to_string())?,
    )
}
pub fn backups() -> Result<Vec<WorkbenchConfigBackup>, String> {
    let mut result = Vec::new();
    let entries = match std::fs::read_dir(backup_dir()) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(result),
        Err(error) => return Err(error.to_string()),
    };
    for entry in entries.filter_map(Result::ok).take(500) {
        if let Some(id) = entry.path().file_stem().and_then(|n| n.to_str()) {
            if let Ok(backup) = read_backup(id) {
                result.push(backup.public);
            }
        }
    }
    result.sort_by_key(|backup| std::cmp::Reverse(backup.created_at_ms));
    result.truncate(50);
    Ok(result)
}
pub fn preview_restore(id: String) -> Result<WorkbenchConfigPlan, String> {
    let original = read_backup(&id)?;
    if original.public.restored {
        return Err("此备份已经恢复".into());
    }
    if target(&original.public.source, &original.scope)? != original.public.target {
        return Err("当前配置路径与备份不一致，拒绝恢复".into());
    }
    if current(&original.public.target, &original.scope)? != original.after {
        return Err("备份之后配置已被修改，拒绝覆盖；请手动合并原值".into());
    }
    let display = |content: &Option<String>| {
        if original.scope == "env" {
            content.clone()
        } else {
            content.as_deref().and_then(|body| {
                configured_value(&original.public.source, body)
                    .ok()
                    .flatten()
            })
        }
        .map(|value| redact(&value))
        .unwrap_or_else(|| "未设置".into())
    };
    let public = WorkbenchConfigPlan {
        token: token(),
        source: original.public.source.clone(),
        target: original.public.target.clone(),
        before: display(&original.after),
        after: display(&original.before),
        impact: vec![
            format!("恢复 {}；不会覆盖后续修改。", original.public.target),
            "原文件不存在时恢复为空文件；新备份记录本次恢复前的内容。".into(),
        ],
        expires_at_ms: now_ms() + TTL.as_millis() as u64,
    };
    let restored_value = if original.scope == "file" {
        Some(original.before.unwrap_or_default())
    } else {
        original.before
    };
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: original.public.source,
            target: original.public.target,
            created_at_ms: now_ms(),
            restored: false,
        },
        scope: original.scope,
        before: original.after,
        after: restored_value,
    };
    store_plan(Pending {
        public: public.clone(),
        backup,
        created: Instant::now(),
        restore_id: Some(id),
    })?;
    Ok(public)
}

#[cfg(test)]
mod tests;
