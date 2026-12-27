//! DSH 插件更新（Flavor v2）的传输对象。

use serde::{Deserialize, Serialize};

/// 插件来源类型：决定"最新版本"怎么取、能不能更新。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginSourceKind {
    /// profile package.json 的 npm 依赖。
    Npm,
    /// node_modules 下带 .git，更新走 git pull。
    Git,
    /// link:/file:/workspace: 本地目录，不更新。
    Local,
    /// npm 全局安装的 dsh-*。
    Global,
}

/// 一行的状态判定。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginUpdateState {
    Outdated,
    Current,
    /// 只有预发布版本，且未开启 allow_prerelease。
    Prerelease,
    /// 新版本尚未过发布隔离期。
    Quarantined,
    /// git / link，本地目录不参与 npm 更新。
    Local,
    /// 查询失败。
    Unknown,
}

/// 一行插件的静态信息。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginRowDto {
    pub name: String,
    pub version_spec: String,
    pub installed: String,
    pub latest: String,
    pub source: PluginSourceKind,
    pub state: PluginUpdateState,
    pub registry: String,
    pub isolation_hours: f64,
    pub published_at: String,
    pub note: String,
}

/// 清单。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginInventoryDto {
    pub profile: String,
    pub rows: Vec<PluginRowDto>,
    pub registry: String,
    pub pnpm: String,
    pub node: String,
    pub dsh_version: String,
}

/// 预演中单个插件的变化。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginChangeDto {
    pub name: String,
    pub current: String,
    pub target: String,
    /// manifest / git / lock
    pub scope: String,
    pub from: String,
    pub to: String,
    pub reason: String,
}

/// 安装前后需要停、起或校验的进程。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeProcessDto {
    pub name: String,
    pub pid: u32,
    pub port: u16,
    pub version: String,
    pub start_command: String,
    pub stop_command: String,
    pub status_command: String,
    /// 会自动拉起自己的 daemon。
    pub self_restart: bool,
    pub stop_now: bool,
}

/// 系统前置检查。
#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SystemCheckDto {
    pub node_version: String,
    pub node_ok: bool,
    pub disk_free_bytes: i64,
    pub disk_needed_bytes: i64,
    pub writable: bool,
}

/// 预演计划。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginPlanDto {
    pub profile: String,
    /// pnpm / git / none
    pub strategy: String,
    pub require_frozen: bool,
    pub changes: Vec<PluginChangeDto>,
    pub processes: Vec<RuntimeProcessDto>,
    pub skipped: Vec<String>,
    pub notes: Vec<String>,
    pub warnings: Vec<String>,
    pub system: SystemCheckDto,
    pub command: String,
    pub exit_code_on_apply: i32,
}

/// 某个插件的可选版本，供安装前下拉选择。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginVersionDto {
    pub version: String,
    pub published_at: String,
    /// 已安装的就是这个版本。
    pub installed: bool,
    /// registry 的 latest 指向它。
    pub latest: bool,
    /// 发布未满冷却期，pnpm 会拒绝安装。
    pub cooling: bool,
    /// 预发布版本。
    pub prerelease: bool,
}

/// 回滚点。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RollbackCheckpointDto {
    pub id: String,
    pub at: String,
    pub reason: String,
}

/// 安装过程中推给页面的进度事件。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginRunEvent {
    /// phase / log / done
    pub kind: String,
    pub plugin: String,
    pub message: String,
    pub progress: f64,
    /// snapshot / stop / manifest / install / verify / rollback / restart
    pub phase: String,
}

/// 一次安装的结果。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginRunDto {
    pub ok: bool,
    /// 用户主动取消（或超时被杀）而不是安装本身失败。页面据此显示「已取消」。
    pub cancelled: bool,
    pub strategy: String,
    pub message: String,
    pub steps: Vec<String>,
    pub snapshot: Option<String>,
}
