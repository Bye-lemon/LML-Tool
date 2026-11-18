//! 本机 Harness 注册表：五个内置定义、安装探测与路径覆盖。
//!
//! 探测读环境变量与文件系统；JSON 里读不到版本的条目另跑一次 `<exe> --version`（5s 超时），
//! 输出里没有版本号时 version 为 null。
//!
//! 覆盖文件 ~/.lml-tool/harnesses.json：
//! {"version":1,"overrides":{"<id>":{"configDir"?,"skillsDir"?,"sessionsDir"?}}}
//! 覆盖只替换路径字段，不改变可执行文件判定；文件无法解析时改名备份并按空覆盖继续。

mod detect;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::audit::audit_command_result;

const CONFIG_FILE: &str = "harnesses.json";

/// harness_registry_set_override 接受的字段名。
const OVERRIDE_FIELDS: [&str; 3] = ["configDir", "skillsDir", "sessionsDir"];

/// 版本来源：一个 JSON 文件的键。
#[derive(Debug, Clone, Copy)]
pub(super) enum VersionSource {
    /// 相对配置目录。
    Config(&'static str, &'static str),
    /// 相对可执行文件所在目录。
    Exe(&'static str, &'static str),
}

/// 一个内置 Harness 的静态定义；目录字段是相对用户主目录的默认值。
pub(super) struct Builtin {
    pub id: &'static str,
    pub label: &'static str,
    /// PATH 里的命令名。
    pub cmd: &'static str,
    /// 已知安装目录下的应用子目录与可执行文件名。
    pub app_dir: &'static str,
    pub exe_name: &'static str,
    /// npm 全局 shim 的文件名，落在 %APPDATA%\npm 下。
    pub shim: Option<&'static str>,
    pub config_dir: &'static str,
    pub skills_dir: &'static str,
    pub sessions_dir: &'static str,
    pub version: Option<VersionSource>,
    pub notes: &'static [&'static str],
}

static BUILTINS: [Builtin; 5] = [
    Builtin {
        id: "ai4se",
        label: "AI4SE",
        cmd: "ai4se",
        app_dir: "AI4SE",
        exe_name: "AI4SE.exe",
        shim: None,
        config_dir: r".ai4se",
        skills_dir: r".ai4se\skills",
        sessions_dir: r".ai4se\sessions",
        version: Some(VersionSource::Exe(
            r"resources\app.asar.unpacked\package.json",
            "version",
        )),
        notes: &[
            "PATH 没有 ai4se 命令，按已知安装目录探测可执行文件",
            r"CLI 入口 resources\app.asar.unpacked\lib\bin.js 需要系统 node 启动",
        ],
    },
    Builtin {
        id: "codex",
        label: "Codex",
        cmd: "codex",
        app_dir: "Codex",
        exe_name: "codex.exe",
        shim: Some("codex.cmd"),
        config_dir: r".codex",
        skills_dir: r".codex\skills",
        sessions_dir: r".codex\sessions",
        version: None,
        notes: &[
            "PATH 命中的是 npm shim（转调 node 脚本），不是独立可执行文件",
            r"版本要跑 codex --version；~\.codex\version.json 是更新检查缓存，不是已装版本",
        ],
    },
    Builtin {
        id: "claude",
        label: "Claude Code",
        cmd: "claude",
        app_dir: "Claude",
        exe_name: "claude.exe",
        shim: Some("claude.cmd"),
        config_dir: r".claude",
        skills_dir: r".claude\skills",
        sessions_dir: r".claude\projects",
        version: None,
        notes: &[
            r"会话在 ~\.claude\projects（目录 slug\会话 id.jsonl），该目录可能为空",
            r"版本要跑 claude --version；~\.claude.json 没有 version 字段",
        ],
    },
    Builtin {
        id: "workbuddy",
        label: "WorkBuddy",
        cmd: "workbuddy",
        app_dir: "WorkBuddy",
        exe_name: "WorkBuddy.exe",
        shim: None,
        config_dir: r".workbuddy",
        skills_dir: r".workbuddy\skills",
        sessions_dir: r".workbuddy\projects",
        version: Some(VersionSource::Config("last-launch.json", "version")),
        notes: &[
            "PATH 没有 workbuddy 命令，按已知安装目录探测可执行文件",
            r"~\.workbuddy\sessions 是进程心跳注册表，会话日志在 projects",
        ],
    },
    Builtin {
        id: "opencode",
        label: "OpenCode",
        cmd: "opencode",
        app_dir: "OpenCode",
        exe_name: "opencode.exe",
        shim: Some("opencode.cmd"),
        config_dir: r".config\opencode",
        skills_dir: r".config\opencode\skills",
        sessions_dir: r".local\share\opencode",
        version: None,
        notes: &[
            r"会话在数据目录的 opencode.db（SQLite），没有按会话的 JSONL；~\.opencode 不存在",
            "凭据在数据目录 auth.json，不在配置目录",
        ],
    },
];

/// source 为 auto 表示三个路径都来自默认值，override 表示至少一个来自覆盖文件，
/// 被覆盖的字段另以「覆盖字段：a、b」记入 notes。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessEntry {
    pub id: String,
    pub label: String,
    /// 探测到的可执行文件或 shim；未找到为空串。
    pub exe: String,
    pub config_dir: String,
    /// 配置目录当前是否存在；覆盖指向不存在的目录时为 false，不回落默认路径。
    pub config_exists: bool,
    pub skills_dir: String,
    /// 技能目录当前是否存在。
    pub skills_exists: bool,
    pub sessions_dir: String,
    /// 会话目录当前是否存在。
    pub sessions_exists: bool,
    /// 取不到的版本为 null。
    pub version: Option<String>,
    /// 按可执行文件判定，与路径覆盖无关。
    pub installed: bool,
    pub source: String,
    pub notes: Vec<String>,
}

/// 列表视图：条目加覆盖文件的读取结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessRegistryView {
    pub entries: Vec<HarnessEntry>,
    /// 覆盖文件无法解析并被备份时的提示；正常为 null。
    pub warning: Option<String>,
}

/// 一次扫描内的版本探测缓存：同一可执行文件只起一次 --version 进程。
#[derive(Default)]
struct VersionCache {
    probed: HashMap<String, Option<String>>,
}

impl VersionCache {
    fn get(&mut self, exe: &str) -> Option<String> {
        if let Some(version) = self.probed.get(exe) {
            return version.clone();
        }
        let version = detect::probe_version(exe);
        self.probed.insert(exe.to_string(), version.clone());
        version
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OverrideStore {
    #[serde(default)]
    overrides: BTreeMap<String, BTreeMap<String, String>>,
}

pub(crate) fn override_path() -> PathBuf {
    crate::paths::config_dir().join(CONFIG_FILE)
}

/// 文件缺失或读不出来时当作没有覆盖，不告警；内容无法解析时改名备份后按空覆盖继续。
fn read_store(path: &Path) -> (OverrideStore, Option<String>) {
    let Ok(text) = std::fs::read_to_string(path) else {
        return (OverrideStore::default(), None);
    };
    match serde_json::from_str::<OverrideStore>(&text) {
        Ok(store) => (store, None),
        Err(_) => (OverrideStore::default(), Some(backup_corrupt(path))),
    }
}

/// 把无法解析的覆盖文件改名为 `harnesses.json.bak-<unix 秒>`，返回给界面看的提示。
fn backup_corrupt(path: &Path) -> String {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default();
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| CONFIG_FILE.to_string());
    let backup = path.with_file_name(format!("{name}.bak-{stamp}"));
    match std::fs::rename(path, &backup) {
        Ok(()) => format!(
            "覆盖文件无法解析，已备份为 {}，本次按空覆盖处理",
            backup.file_name().unwrap_or_default().to_string_lossy()
        ),
        Err(error) => format!("覆盖文件无法解析，备份失败（{error}），本次按空覆盖处理"),
    }
}

fn write_store(path: &Path, store: &OverrideStore) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("无法创建配置目录：{error}"))?;
    }
    let text = serde_json::to_string_pretty(&json!({ "version": 1, "overrides": store.overrides }))
        .map_err(|error| error.to_string())?;
    crate::atomic_file::write(path, text.as_bytes())
}

fn builtin(id: &str) -> Option<&'static Builtin> {
    BUILTINS.iter().find(|def| def.id == id)
}

fn overridden_fields(fields: Option<&BTreeMap<String, String>>) -> Vec<&'static str> {
    OVERRIDE_FIELDS
        .into_iter()
        .filter(|field| {
            fields.is_some_and(|map| {
                map.get(*field)
                    .is_some_and(|value| !value.trim().is_empty())
            })
        })
        .collect()
}

/// 覆盖字段优先；缺失或空值回落到相对用户主目录的默认值。
fn resolve_dir(
    fields: Option<&BTreeMap<String, String>>,
    field: &str,
    default: &str,
    home: &Path,
) -> String {
    fields
        .and_then(|map| map.get(field))
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| home.join(default).to_string_lossy().into_owned())
}

fn build_entry(
    def: &'static Builtin,
    fields: Option<&BTreeMap<String, String>>,
    home: &Path,
    exe: &str,
    versions: &mut VersionCache,
) -> HarnessEntry {
    let resolve = |field: &str, default: &str| resolve_dir(fields, field, default, home);
    let config_dir = resolve("configDir", def.config_dir);
    let config_exists = Path::new(&config_dir).is_dir();
    let skills_dir = resolve("skillsDir", def.skills_dir);
    let skills_exists = Path::new(&skills_dir).is_dir();
    let sessions_dir = resolve("sessionsDir", def.sessions_dir);
    let sessions_exists = Path::new(&sessions_dir).is_dir();
    let overridden = overridden_fields(fields);
    let version = match def.version {
        Some(source) => detect::read_version(source, &config_dir, exe),
        None => versions.get(exe),
    };
    let mut notes: Vec<String> = def.notes.iter().map(|note| note.to_string()).collect();
    if !overridden.is_empty() {
        notes.push(format!("覆盖字段：{}", overridden.join("、")));
    }
    HarnessEntry {
        id: def.id.to_string(),
        label: def.label.to_string(),
        exe: exe.to_string(),
        config_dir,
        config_exists,
        skills_dir,
        skills_exists,
        sessions_dir,
        sessions_exists,
        version,
        installed: !exe.is_empty(),
        source: if overridden.is_empty() {
            "auto"
        } else {
            "override"
        }
        .to_string(),
        notes,
    }
}

/// 会话扫描需要的最小注册表视图：只有路径，不含可执行文件与版本。
#[derive(Debug, Clone)]
pub(crate) struct SessionsEntry {
    pub id: String,
    /// Claude 的会话日志按配置目录定位（configDir/transcripts）。
    pub config_dir: String,
    pub sessions_dir: String,
}

/// 与 snapshot 共用覆盖文件的合并规则，但不探测可执行文件与版本：
/// 扫描会话的调用方不需要为一次目录遍历启动 --version 子进程。
pub(crate) fn sessions_entries_at(path: &Path, home: &Path) -> Vec<SessionsEntry> {
    let (store, _) = read_store(path);
    BUILTINS
        .iter()
        .map(|def| {
            let fields = store.overrides.get(def.id);
            SessionsEntry {
                id: def.id.to_string(),
                config_dir: resolve_dir(fields, "configDir", def.config_dir, home),
                sessions_dir: resolve_dir(fields, "sessionsDir", def.sessions_dir, home),
            }
        })
        .collect()
}

/// 本机覆盖文件驱动的一组会话来源；配置页改 sessionsDir 后下一次扫描即生效。
pub(crate) fn sessions_entries() -> Vec<SessionsEntry> {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    sessions_entries_at(&override_path(), &home)
}

/// 技能分发需要的最小注册表视图：id、展示名与技能目录，不含可执行文件与版本。
#[derive(Debug, Clone)]
pub(crate) struct SkillsEntry {
    pub id: String,
    pub label: String,
    pub skills_dir: String,
    /// 技能目录当前是否存在；覆盖指向不存在的目录时为 false，不回落默认路径。
    pub skills_exists: bool,
}

/// 与 snapshot 共用同一套覆盖合并规则，但不探测可执行文件与版本：
/// 列举分发目标不需要为一次列举启动 --version 子进程。
pub(crate) fn skills_entries_at(path: &Path, home: &Path) -> Vec<SkillsEntry> {
    skills_targets_at(path, home).0
}

/// 技能目标与覆盖文件的读取告警：文件无法解析时改名备份，目标回落到默认目录，
/// 并把提示带回给调用方；正常为 None。分发本身用不到告警，配置页需要它。
pub(crate) fn skills_targets_at(path: &Path, home: &Path) -> (Vec<SkillsEntry>, Option<String>) {
    let (store, warning) = read_store(path);
    let entries = BUILTINS
        .iter()
        .map(|def| {
            let fields = store.overrides.get(def.id);
            let skills_dir = resolve_dir(fields, "skillsDir", def.skills_dir, home);
            SkillsEntry {
                id: def.id.to_string(),
                label: def.label.to_string(),
                skills_exists: Path::new(&skills_dir).is_dir(),
                skills_dir,
            }
        })
        .collect();
    (entries, warning)
}

fn snapshot() -> HarnessRegistryView {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let (store, warning) = read_store(&override_path());
    let mut versions = VersionCache::default();
    let entries = BUILTINS
        .iter()
        .map(|def| {
            let exe = detect::find_exe(def);
            build_entry(def, store.overrides.get(def.id), &home, &exe, &mut versions)
        })
        .collect();
    HarnessRegistryView { entries, warning }
}

/// 空值表示清除该字段覆盖，回到默认路径。
fn set_override_at(path: &Path, id: &str, field: &str, value: &str) -> Result<(), String> {
    if builtin(id).is_none() {
        return Err(format!("未知的 Harness：{id}"));
    }
    if !OVERRIDE_FIELDS.contains(&field) {
        return Err(format!("未知的路径字段：{field}"));
    }
    let value = value.trim();
    if !value.is_empty() && !Path::new(value).is_absolute() {
        return Err(format!("路径必须是绝对路径：{value}"));
    }
    let (mut store, _) = read_store(path);
    if value.is_empty() {
        if let Some(fields) = store.overrides.get_mut(id) {
            fields.remove(field);
        }
        store.overrides.retain(|_, fields| !fields.is_empty());
    } else {
        store
            .overrides
            .entry(id.to_string())
            .or_default()
            .insert(field.to_string(), value.to_string());
    }
    write_store(path, &store)
}

fn reset_at(path: &Path, id: &str) -> Result<(), String> {
    if builtin(id).is_none() {
        return Err(format!("未知的 Harness：{id}"));
    }
    let (mut store, _) = read_store(path);
    if store.overrides.remove(id).is_none() {
        return Ok(());
    }
    write_store(path, &store)
}

/// 内置定义 + 覆盖合并 + 可执行文件与版本探测。
#[tauri::command]
pub async fn harness_registry_list() -> Result<HarnessRegistryView, String> {
    crate::blocking::run(snapshot).await
}

/// 重新探测。与 list 同源，供页面显式重扫调用。
#[tauri::command]
pub async fn harness_registry_scan() -> Result<HarnessRegistryView, String> {
    crate::blocking::run(snapshot).await
}

#[tauri::command]
pub async fn harness_registry_set_override(
    id: String,
    field: String,
    value: String,
) -> Result<HarnessRegistryView, String> {
    crate::blocking::run(move || {
        let outcome = set_override_at(&override_path(), &id, &field, &value);
        audit_command_result(
            "harness_registry_set_override",
            json!({ "id": id, "field": field, "value": value }),
            outcome,
        )?;
        Ok(snapshot())
    })
    .await?
}

#[tauri::command]
pub async fn harness_registry_reset(id: String) -> Result<HarnessRegistryView, String> {
    crate::blocking::run(move || {
        let outcome = reset_at(&override_path(), &id);
        audit_command_result("harness_registry_reset", json!({ "id": id }), outcome)?;
        Ok(snapshot())
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let unique = format!(
            "lml-harness-registry-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or_default()
        );
        let path = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    fn entry_at(store_path: &Path, id: &str, home: &Path, exe: &str) -> HarnessEntry {
        let (store, _) = read_store(store_path);
        let mut versions = VersionCache::default();
        // 单测不启动子进程：把该可执行文件的探测结果预先记成「取不到」。
        versions.probed.insert(exe.to_string(), None);
        build_entry(
            builtin(id).unwrap(),
            store.overrides.get(id),
            home,
            exe,
            &mut versions,
        )
    }

    fn path_of(path: PathBuf) -> String {
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn definitions_cover_five_harnesses() {
        let ids: Vec<&str> = BUILTINS.iter().map(|def| def.id).collect();
        assert_eq!(
            ids,
            vec!["ai4se", "codex", "claude", "workbuddy", "opencode"]
        );
        assert!(BUILTINS
            .iter()
            .all(|def| !def.label.is_empty() && !def.skills_dir.is_empty()));
        assert_eq!(
            builtin("opencode").unwrap().sessions_dir,
            r".local\share\opencode"
        );
    }

    #[test]
    fn override_replaces_only_requested_field() {
        let base = temp_dir("merge");
        let store = base.join(CONFIG_FILE);
        let home = base.join("home");
        set_override_at(&store, "codex", "configDir", r"D:\codex-home").unwrap();

        let codex = entry_at(&store, "codex", &home, r"C:\bin\codex.cmd");
        assert_eq!(codex.config_dir, r"D:\codex-home");
        assert_eq!(codex.skills_dir, path_of(home.join(r".codex\skills")));
        assert_eq!(codex.source, "override");
        assert!(codex.notes.iter().any(|note| note == "覆盖字段：configDir"));

        let claude = entry_at(&store, "claude", &home, "");
        assert_eq!(claude.source, "auto");
        assert_eq!(claude.config_dir, path_of(home.join(r".claude")));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn reset_clears_all_fields_for_one_id() {
        let base = temp_dir("reset");
        let store = base.join(CONFIG_FILE);
        let home = base.join("home");
        set_override_at(&store, "claude", "configDir", r"D:\c1").unwrap();
        set_override_at(&store, "claude", "skillsDir", r"D:\c2").unwrap();
        set_override_at(&store, "codex", "configDir", r"D:\k1").unwrap();

        reset_at(&store, "claude").unwrap();

        let claude = entry_at(&store, "claude", &home, "");
        assert_eq!(claude.config_dir, path_of(home.join(r".claude")));
        assert_eq!(claude.skills_dir, path_of(home.join(r".claude\skills")));
        assert_eq!(claude.source, "auto");
        assert_eq!(entry_at(&store, "codex", &home, "").config_dir, r"D:\k1");
        assert!(reset_at(&store, "claude").is_ok());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn empty_value_restores_auto_path() {
        let base = temp_dir("clear");
        let store = base.join(CONFIG_FILE);
        let home = base.join("home");
        set_override_at(&store, "ai4se", "sessionsDir", r"D:\s").unwrap();
        assert_eq!(entry_at(&store, "ai4se", &home, "").sessions_dir, r"D:\s");

        set_override_at(&store, "ai4se", "sessionsDir", "   ").unwrap();
        let ai4se = entry_at(&store, "ai4se", &home, "");
        assert_eq!(ai4se.sessions_dir, path_of(home.join(r".ai4se\sessions")));
        assert_eq!(ai4se.source, "auto");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn unknown_id_field_and_relative_path_are_rejected() {
        let base = temp_dir("invalid");
        let store = base.join(CONFIG_FILE);

        assert!(set_override_at(&store, "cursor", "configDir", r"D:\x").is_err());
        assert!(set_override_at(&store, "codex", "binDir", r"D:\x").is_err());
        assert!(set_override_at(&store, "codex", "configDir", r"relative\dir").is_err());
        assert!(reset_at(&store, "cursor").is_err());
        assert!(!store.exists(), "非法请求不应写配置文件");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn installed_follows_executable_not_override_directory() {
        let base = temp_dir("installed");
        let store = base.join(CONFIG_FILE);
        let home = base.join("home");
        let missing = base.join("missing");
        set_override_at(&store, "workbuddy", "configDir", &path_of(missing.clone())).unwrap();

        let entry = entry_at(
            &store,
            "workbuddy",
            &home,
            r"D:\Programs\WorkBuddy\WorkBuddy.exe",
        );
        assert!(entry.installed);
        assert_eq!(entry.config_dir, path_of(missing.clone()));
        assert!(!missing.exists());
        assert!(!entry.config_exists, "缺失的配置目录照原样显示，不回退默认");

        let absent = entry_at(&store, "workbuddy", &home, "");
        assert!(!absent.installed);
        assert_eq!(absent.version, None);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn version_reads_json_key_from_config_dir() {
        let base = temp_dir("version");
        let home = base.join("home");
        std::fs::create_dir_all(home.join(r".workbuddy")).unwrap();
        std::fs::write(
            home.join(r".workbuddy\last-launch.json"),
            r#"{ "version": "5.11.3" }"#,
        )
        .unwrap();

        let entry = entry_at(&base.join(CONFIG_FILE), "workbuddy", &home, "");
        assert_eq!(entry.version.as_deref(), Some("5.11.3"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn entry_serializes_with_camel_case_keys() {
        let base = temp_dir("serde");
        let entry = entry_at(&base.join(CONFIG_FILE), "codex", &base, "");
        let value = serde_json::to_value(&entry).unwrap();
        for key in [
            "id",
            "label",
            "exe",
            "configDir",
            "configExists",
            "skillsDir",
            "skillsExists",
            "sessionsDir",
            "sessionsExists",
            "version",
            "installed",
            "source",
            "notes",
        ] {
            assert!(value.get(key).is_some(), "缺少字段 {key}");
        }
        assert!(value["version"].is_null());

        let _ = std::fs::remove_dir_all(&base);
    }

    /// 目录下唯一的备份文件。
    fn backup_files(directory: &Path) -> Vec<PathBuf> {
        let mut found: Vec<PathBuf> = std::fs::read_dir(directory)
            .unwrap()
            .filter_map(|entry| entry.ok().map(|entry| entry.path()))
            .filter(|path| path.to_string_lossy().contains(".bak-"))
            .collect();
        found.sort();
        found
    }

    #[test]
    fn unparsable_store_is_backed_up_and_reported() {
        let base = temp_dir("corrupt-json");
        let store = base.join(CONFIG_FILE);
        std::fs::write(&store, "{ not json").unwrap();

        let (parsed, warning) = read_store(&store);
        assert!(parsed.overrides.is_empty(), "损坏的覆盖按空覆盖继续");
        assert!(!store.exists(), "原文件应被改名");
        assert!(warning.unwrap().contains(".bak-"), "提示里要写清备份文件名");

        let backups = backup_files(&base);
        assert_eq!(backups.len(), 1);
        assert_eq!(std::fs::read_to_string(&backups[0]).unwrap(), "{ not json");

        let (again, quiet) = read_store(&store);
        assert!(again.overrides.is_empty());
        assert!(quiet.is_none(), "文件缺失不再告警");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn wrong_field_type_store_is_backed_up_and_reported() {
        let base = temp_dir("corrupt-type");
        let store = base.join(CONFIG_FILE);
        std::fs::write(&store, r#"{ "version": 1, "overrides": { "codex": 3 } }"#).unwrap();

        let (parsed, warning) = read_store(&store);
        assert!(parsed.overrides.is_empty(), "字段类型不符按空覆盖继续");
        assert!(warning.is_some_and(|text| text.contains("harnesses.json.bak-")));
        assert_eq!(backup_files(&base).len(), 1);
        assert!(!store.exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn valid_store_is_not_backed_up() {
        let base = temp_dir("valid");
        let store = base.join(CONFIG_FILE);
        std::fs::write(
            &store,
            r#"{ "version": 1, "overrides": { "codex": { "configDir": "D:\\codex" } } }"#,
        )
        .unwrap();

        let (parsed, warning) = read_store(&store);
        assert_eq!(parsed.overrides["codex"]["configDir"].as_str(), r"D:\codex");
        assert!(warning.is_none());
        assert!(backup_files(&base).is_empty());
        assert!(store.exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn corrupt_store_warns_and_falls_back_to_default_skills_dirs() {
        let base = temp_dir("skills-corrupt");
        let store = base.join(CONFIG_FILE);
        let home = base.join("home");
        std::fs::write(&store, "{ not json").unwrap();

        let (entries, warning) = skills_targets_at(&store, &home);
        let ids: Vec<&str> = entries.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["ai4se", "codex", "claude", "workbuddy", "opencode"]
        );
        assert!(warning.is_some_and(|text| text.contains("harnesses.json.bak-")));
        assert!(!store.exists(), "损坏文件应被改名备份");
        assert_eq!(
            entries[1].skills_dir,
            path_of(home.join(r".codex\skills")),
            "覆盖文件损坏时回落到默认目录"
        );
        assert_eq!(
            entries[4].skills_dir,
            path_of(home.join(r".config\opencode\skills"))
        );

        let (_, quiet) = skills_targets_at(&store, &home);
        assert!(quiet.is_none(), "文件已备份，再读不再告警");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn directory_existence_is_reported_per_field() {
        let base = temp_dir("exists");
        let home = base.join("home");
        std::fs::create_dir_all(home.join(".claude").join("skills")).unwrap();

        let claude = entry_at(&base.join(CONFIG_FILE), "claude", &home, "");
        assert!(claude.config_exists);
        assert!(claude.skills_exists);
        assert!(
            !claude.sessions_exists,
            "~/.claude/projects 不存在时应为 false"
        );

        let codex = entry_at(&base.join(CONFIG_FILE), "codex", &home, "");
        assert!(!codex.config_exists && !codex.skills_exists && !codex.sessions_exists);

        let _ = std::fs::remove_dir_all(&base);
    }
}
