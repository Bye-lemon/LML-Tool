//! Preview, apply and restore source configuration changes as guarded transactions.
mod download;
mod formats;
mod inspection;
pub(crate) mod trust;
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
    /// 一层写入可能覆盖多个目标：环境变量层是地址变量与信任变量各一条。
    backups: Vec<Backup>,
    created: Instant,
}
fn plans() -> &'static Mutex<HashMap<String, Pending>> {
    static PLANS: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
    PLANS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn backup_dir() -> PathBuf {
    crate::paths::config_dir().join("development-backups")
}
/// 备份目录一次最多读取多少条记录；超过时整批恢复会明确拒绝，而不是悄悄少恢复一个目标。
const BACKUP_SCAN_LIMIT: usize = 5000;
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

/// 一层写入可能覆盖多个目标：环境变量层的地址变量与信任变量各一条，文件层一条（整份文件）。
fn build_layer(
    id: &str,
    scope: &str,
    value: &str,
    batch: &str,
) -> Result<Vec<(WorkbenchConfigPlan, Backup)>, String> {
    let spec = source(id)?;
    let clean = validate_source_value(id, value)?;
    let destination = target(id, scope)?;
    let before = current(&destination, scope)?;
    if id == "nvm" && scope == "file" && before.is_none() {
        return Err(
            "nvm 的 settings.txt 不存在；先运行一次 nvm 命令让它生成默认配置，再回来修改".into(),
        );
    }
    let conflict = other_layer_lines(id, scope, &clean);
    if scope == "env" {
        let name = spec
            .env
            .ok_or("该软件源没有用户环境变量层，请只写入它自己的配置文件")?;
        let mut impact = vec![
            format!("仅修改 Windows 用户环境变量 HKCU：{name}"),
            "执行前备份原值；文件备份可能包含原配置中的凭据，保存在本机 .lml-tool/development-backups。".into(),
            "仅写入持久化用户环境；已打开终端和当前应用进程不会同步更新。新进程仍可能继承父进程的旧环境。".into(),
            "若该变量由「环境变量」页的 Profile 管理，下次套用 Profile 会覆盖这里的值。".into(),
        ];
        impact.extend(conflict.iter().cloned());
        let mut entries = vec![entry(
            id,
            scope,
            name,
            batch,
            before.clone(),
            Some(clean.clone()),
            display_value(&before),
            redact(&clean),
            impact,
        )];
        for trust_name in trust::env_names(id) {
            let existing = crate::env::read_user_env(trust_name);
            let desired = trust::env_value(
                id,
                &clean,
                trust_name,
                existing.as_deref(),
                before.as_deref(),
            );
            if existing.is_none() && desired.is_none() {
                continue;
            }
            let mut impact = vec![format!(
                "与 {name} 一起写入：{trust_name} 是明文地址需要的信任声明；只写地址时该工具会拒绝这个源。"
            )];
            impact.extend(conflict.iter().cloned());
            if desired.is_none() {
                impact.push("本次地址不需要这条声明，删除该变量。".into());
            }
            entries.push(entry(
                id,
                scope,
                trust_name,
                batch,
                existing.clone(),
                desired.clone(),
                display_value(&existing),
                desired
                    .as_deref()
                    .map(redact)
                    .unwrap_or_else(|| "（删除）".into()),
                impact,
            ));
        }
        return Ok(entries);
    }
    // 文件层：整份文件一条，信任声明与前缀地址写在同一份文件里。
    let rewritten = rewrite(id, before.as_deref().unwrap_or(""), &clean)?;
    let previous = configured_value(id, before.as_deref().unwrap_or(""))
        .ok()
        .flatten();
    let after = trust::apply_file(id, &rewritten, &clean, previous.as_deref())?;
    let trust_changed = after != rewritten;
    let mut impact = vec![
        format!("仅修改用户配置文件：{destination}"),
        "执行前备份原值；文件备份可能包含原配置中的凭据，保存在本机 .lml-tool/development-backups。".into(),
    ];
    if let Some(env) = spec.env {
        impact.push(format!(
            "不会修改项目文件或 {env}。更高优先级配置仍可能覆盖本次修改。"
        ));
    } else if id == "nvm" {
        impact.push(
            "nvm 只读取这一处配置；改动对之后启动的 nvm 命令生效，已打开的终端不受影响。".into(),
        );
        impact.push(
            "settings.txt 在 nvm 安装目录；写入失败时请用管理员终端执行 nvm node_mirror。".into(),
        );
    }
    if trust_changed {
        impact.push(
            "该地址是明文 http，同一份配置文件里会同时写上它需要的信任声明；换回 https 时自动移除。".into(),
        );
    }
    impact.extend(conflict);
    let before_display = configured_value(id, before.as_deref().unwrap_or(""))
        .ok()
        .flatten()
        .map(|v| redact(&v))
        .unwrap_or_else(|| "未设置".into());
    Ok(vec![entry(
        id,
        scope,
        &destination,
        batch,
        before,
        Some(after),
        before_display,
        redact(&clean),
        impact,
    )])
}

/// 一个写入目标的计划与备份；展示用的值可能不存在，删除时显示为「（删除）」。
fn display_value(value: &Option<String>) -> String {
    value
        .as_deref()
        .map(redact)
        .unwrap_or_else(|| "未设置".into())
}

#[allow(clippy::too_many_arguments)]
fn entry(
    id: &str,
    scope: &str,
    target_name: &str,
    batch: &str,
    before: Option<String>,
    after: Option<String>,
    before_display: String,
    after_display: String,
    impact: Vec<String>,
) -> (WorkbenchConfigPlan, Backup) {
    let public = WorkbenchConfigPlan {
        token: token(),
        source: id.to_string(),
        target: target_name.to_string(),
        before: before_display,
        after: after_display,
        impact,
        expires_at_ms: now_ms() + TTL.as_millis() as u64,
    };
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: id.to_string(),
            target: target_name.to_string(),
            created_at_ms: now_ms(),
            restored: false,
            batch: batch.to_string(),
        },
        scope: scope.to_string(),
        before,
        after,
    };
    (public, backup)
}

/// 另一层的当前值：写入一层时告诉用户另一层是否会覆盖它，两层不一致时配置层不生效。
fn other_layer_lines(id: &str, scope: &str, clean: &str) -> Vec<String> {
    if scope == "env" {
        let Ok(path) = user_file(id) else {
            return Vec::new();
        };
        let Ok(Some(body)) = read_file(&path) else {
            return Vec::new();
        };
        let Ok(Some(other)) = configured_value(id, &body) else {
            return Vec::new();
        };
        if other.trim() == clean {
            return Vec::new();
        }
        return vec![format!(
            "同一工具的用户配置文件里当前是 {}；多数工具以环境变量为准，两层不一致时这一层不会生效。",
            redact(&other)
        )];
    }
    let Some(env) = source(id).ok().and_then(|spec| spec.env) else {
        return Vec::new();
    };
    match crate::env::read_user_env(env) {
        Some(other) if other.trim() != clean => vec![format!(
            "环境变量 {env} 当前是 {}，会覆盖本次文件修改；两层都写请勾选用户环境变量。",
            redact(&other)
        )],
        _ => Vec::new(),
    }
}

pub fn preview_config(
    id: String,
    scope: String,
    value: String,
) -> Result<WorkbenchConfigPlan, String> {
    if scope == "both" {
        return Err("同时写入两层请使用按层预览".into());
    }
    let batch = token();
    let mut entries = build_layer(&id, &scope, &value, &batch)?;
    let public = entries[0].0.clone();
    let backups = entries.drain(..).map(|(_, backup)| backup).collect();
    store_plan(Pending {
        public: public.clone(),
        backups,
        created: Instant::now(),
    })?;
    Ok(public)
}

struct Group {
    backups: Vec<Backup>,
    /// 整批恢复时要标记为已恢复的原始备份。
    restore_ids: Vec<String>,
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
    let batch = token();
    for scope in &scopes {
        for (plan, backup) in build_layer(&id, scope, &value, &batch)? {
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
            restore_ids: Vec::new(),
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
    for (applied, backup) in group.backups.iter().enumerate() {
        if target(&backup.public.source, &backup.scope)? != backup.public.target {
            return Err(restore_applied(
                "配置路径已变化，请重新预览",
                &group.backups[..applied],
            ));
        }
        if let Err(error) = persist_change(backup, &backup_path(&backup.public.id)?) {
            return Err(restore_applied(&error, &group.backups[..=applied]));
        }
    }
    for id in &group.restore_ids {
        if let Ok(mut original) = read_backup(id) {
            original.public.restored = true;
            atomic_write(
                &backup_path(id)?,
                &serde_json::to_vec_pretty(&original).map_err(|e| e.to_string())?,
            )?;
        }
    }
    Ok(format!(
        "已写入 {} 个目标并回读确认（环境变量层的地址与信任声明分别计数），原值已有本机备份。是否被项目或进程配置覆盖，请重新扫描来源；下载可用性需单独测试。",
        group.backups.len()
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
    for (applied, backup) in pending.backups.iter().enumerate() {
        if target(&backup.public.source, &backup.scope)? != backup.public.target {
            return Err(restore_applied(
                "配置路径已变化，请重新预览",
                &pending.backups[..applied],
            ));
        }
        if let Err(error) = persist_change(backup, &backup_path(&backup.public.id)?) {
            return Err(restore_applied(&error, &pending.backups[..=applied]));
        }
    }

    Ok("配置已写入并回读确认，原值已有本机备份。是否被项目或进程配置覆盖，请重新扫描来源；下载可用性需单独测试。".into())
}

/// Scene file changes share the source editor's exact rewrite, backup and CAS.
/// Environment-layer selections are merged into the scene's native env step.
pub(crate) struct SceneSource {
    pub preview: WorkbenchConfigPlan,
    backup: Backup,
}
/// 供环境场景单元测试注入"文件层软件源"步骤，不触碰真实文件。
#[cfg(test)]
pub(crate) fn scene_source_for_test(
    preview: WorkbenchConfigPlan,
    target: &str,
) -> Result<SceneSource, String> {
    let backup = serde_json::from_value(serde_json::json!({
        "public": {
            "id": "00000000000000000000000000000000",
            "source": "pip",
            "target": target,
            "createdAtMs": 0,
            "restored": false,
            "batch": "00000000000000000000000000000000"
        },
        "scope": "file",
        "before": null,
        "after": "test"
    }))
    .map_err(|error| error.to_string())?;
    Ok(SceneSource { preview, backup })
}
pub(crate) fn prepare_scene_file(id: &str, value: &str) -> Result<SceneSource, String> {
    let preview = preview_config(id.into(), "file".into(), value.into())?;
    let pending = plans()
        .lock()
        .map_err(|_| "软件源预览不可用")?
        .remove(&preview.token)
        .ok_or("软件源预览丢失")?;
    let backup = pending.backups.into_iter().next().ok_or("软件源预览丢失")?;
    Ok(SceneSource { preview, backup })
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
    for entry in entries.filter_map(Result::ok).take(BACKUP_SCAN_LIMIT) {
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
/// 是否属于同一次写入：批次相同、都还没恢复、且不是同一条记录。
fn same_batch(candidate: &Backup, original: &Backup) -> bool {
    !original.public.batch.is_empty()
        && !candidate.public.restored
        && candidate.public.id != original.public.id
        && candidate.public.batch == original.public.batch
}

/// 同一次写入写下的其他备份；旧记录没有批次号时只含它自己。
fn batch_members(original: &Backup) -> Result<Vec<Backup>, String> {
    let mut members = vec![original.clone()];
    if original.public.batch.is_empty() {
        return Ok(members);
    }
    let entries = match std::fs::read_dir(backup_dir()) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(members),
        Err(error) => return Err(error.to_string()),
    };
    // 目录顺序不代表写入顺序，所以整批成员必须扫完整个目录才能确认。
    for (scanned, entry) in entries.filter_map(Result::ok).enumerate() {
        if scanned >= BACKUP_SCAN_LIMIT {
            return Err(
                "备份记录过多，无法确认同一次写入的全部目标；请先清理 .lml-tool/development-backups".into(),
            );
        }
        let path = entry.path();
        let Some(id) = path.file_stem().and_then(|name| name.to_str()) else {
            continue;
        };
        if id == original.public.id {
            continue;
        }
        let Ok(candidate) = read_backup(id) else {
            continue;
        };
        if !same_batch(&candidate, original) {
            continue;
        }
        members.push(candidate);
    }
    members.sort_by(|left, right| {
        left.public
            .created_at_ms
            .cmp(&right.public.created_at_ms)
            .then_with(|| left.public.id.cmp(&right.public.id))
    });
    Ok(members)
}

/// 单个目标能不能恢复：值必须还是这次写入留下的值，否则保留现状并给出原因。
fn restore_skip(
    actual: &Option<String>,
    after: &Option<String>,
    before: &Option<String>,
) -> Option<&'static str> {
    if actual == after {
        return None;
    }
    Some(if actual == before {
        "当前已经是写入前的值"
    } else {
        "备份之后被修改过，保留当前值"
    })
}

/// 整批恢复预览：同一次写入写下的每个目标一起写回；之后被改过的目标跳过并说明原因。
pub fn preview_restore(id: String) -> Result<WorkbenchSourceLayersPlan, String> {
    let original = read_backup(&id)?;
    if original.public.restored {
        return Err("此备份已经恢复".into());
    }
    let members = batch_members(&original)?;
    let batch = token();
    let mut layers = Vec::new();
    let mut backups = Vec::new();
    let mut restore_ids = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    for member in &members {
        if target(&member.public.source, &member.scope)? != member.public.target {
            skipped.push(format!("{}：配置路径已变化", member.public.target));
            continue;
        }
        let actual = current(&member.public.target, &member.scope)?;
        if let Some(reason) = restore_skip(&actual, &member.after, &member.before) {
            skipped.push(format!("{}：{reason}", member.public.target));
            continue;
        }
        let display = |content: &Option<String>| {
            if member.scope == "env" {
                content.clone()
            } else {
                content
                    .as_deref()
                    .and_then(|body| configured_value(&member.public.source, body).ok().flatten())
            }
            .map(|value| redact(&value))
            .unwrap_or_else(|| "未设置".into())
        };
        layers.push(WorkbenchSourceLayer {
            scope: member.scope.clone(),
            target: member.public.target.clone(),
            before: display(&member.after),
            after: display(&member.before),
        });
        backups.push(Backup {
            public: WorkbenchConfigBackup {
                id: token(),
                source: member.public.source.clone(),
                target: member.public.target.clone(),
                created_at_ms: now_ms(),
                restored: false,
                batch: batch.clone(),
            },
            scope: member.scope.clone(),
            before: member.after.clone(),
            after: if member.scope == "file" {
                Some(member.before.clone().unwrap_or_default())
            } else {
                member.before.clone()
            },
        });
        restore_ids.push(member.public.id.clone());
    }
    if backups.is_empty() {
        return Err(format!("没有可恢复的目标：{}", skipped.join("；")));
    }
    let mut impact = vec![
        "写回备份时的原值；这次恢复本身也会留下新备份，原文件不存在时恢复为空文件。".to_string(),
    ];
    impact.extend(skipped.iter().cloned());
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
            restore_ids,
            created: Instant::now(),
        },
    );
    Ok(WorkbenchSourceLayersPlan {
        token,
        source: original.public.source,
        value: String::new(),
        layers,
        impact,
        expires_at_ms: now_ms() + TTL.as_millis() as u64,
    })
}

#[cfg(test)]
mod tests;
