//! DSH 插件更新的 Tauri 命令层：薄封装，业务在 crate::dsh_plugins。

use serde_json::json;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use crate::activity::{begin_activity, ActivitySource, TransferHandle};
use crate::audit::{audit_command_err, audit_command_ok};
use crate::dsh_plugins::{
    self, ApplyRequestDto, PluginInventoryDto, PluginPlanDto, PluginRunDto, PluginRunEvent,
    PluginUpdateSettings, PluginVersionDto, RollbackCheckpointDto, RuntimeProcessDto,
};
use crate::error::AppError;
use crate::task_manager::TaskError;

#[tauri::command]
pub fn dsh_plugins_settings() -> PluginUpdateSettings {
    dsh_plugins::load_settings()
}

#[tauri::command]
pub fn dsh_plugins_settings_token() -> String {
    dsh_plugins::settings_confirm_token()
}

#[tauri::command]
pub fn dsh_plugins_save_settings(
    settings: PluginUpdateSettings,
    confirm_token: String,
) -> Result<PluginUpdateSettings, AppError> {
    let res = dsh_plugins::save_settings_confirmed(settings, &confirm_token);
    match &res {
        Ok(_) => audit_command_ok("dsh_plugins_save_settings", json!({})),
        Err(err) => audit_command_err("dsh_plugins_save_settings", json!({}), err),
    }
    res.map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn dsh_plugins_inventory(
    profile: Option<String>,
) -> Result<PluginInventoryDto, AppError> {
    dsh_plugins::inventory(profile.as_deref())
        .await
        .map_err(AppError::Internal)
}

#[tauri::command]
pub async fn dsh_plugins_versions(
    profile: Option<String>,
    name: String,
    installed: String,
    min_release_age_hours: f64,
) -> Result<Vec<PluginVersionDto>, AppError> {
    dsh_plugins::versions(profile.as_deref(), &name, &installed, min_release_age_hours)
        .await
        .map_err(AppError::Network)
}

#[tauri::command]
pub async fn dsh_plugins_plan(
    request: dsh_plugins::PlanRequestDto,
) -> Result<PluginPlanDto, AppError> {
    dsh_plugins::plan(request).await.map_err(AppError::Internal)
}

#[tauri::command]
pub async fn dsh_plugins_processes(
    profile: Option<String>,
) -> Result<Vec<RuntimeProcessDto>, AppError> {
    dsh_plugins::running_processes(profile.as_deref()).map_err(AppError::Internal)
}

#[tauri::command]
pub async fn dsh_plugins_apply_token(
    profile: String,
    plugins: Vec<String>,
) -> Result<String, AppError> {
    // 令牌按 apply 实际安装的规范化列表生成；规范化要读清单（会查 registry），放到阻塞线程。
    crate::blocking::run(move || dsh_plugins::apply_confirm_token(&profile, &plugins))
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::InvalidInput)
}

/// 安装与回滚共用：把一次运行登记成后台活动，面板里能看见也能取消。
fn begin_run_activity(title: &str, control: &dsh_plugins::RunControl) -> Arc<TransferHandle> {
    let flag = control.flag();
    Arc::new(begin_activity(
        title,
        ActivitySource::Plugin,
        Some(Arc::new(move || flag.store(true, Ordering::Release))),
    ))
}
fn finish_run_activity(activity: Arc<TransferHandle>, outcome: Result<&PluginRunDto, &String>) {
    let Ok(activity) = Arc::try_unwrap(activity) else {
        return;
    };
    match outcome {
        // 用户取消或超时被杀：活动记「已取消」，别混进失败里。
        Ok(run) if run.cancelled => activity.finish(Err(TaskError::cancelled())),
        Ok(_) => activity.finish(Ok(())),
        Err(error) => activity.finish(Err(TaskError::failed(error))),
    }
}
/// 面板里那一行只留阶段名和阶段消息，不把 pnpm 的每行日志都塞进去。
fn phase_label(phase: &str) -> &'static str {
    match phase {
        "snapshot" => "回滚快照",
        "stop" => "停止进程",
        "manifest" => "写入清单",
        "install" => "安装依赖",
        "verify" => "校验结果",
        "rollback" => "回退失败项",
        "restart" => "拉起进程",
        _ => "处理中",
    }
}

#[tauri::command]
pub async fn dsh_plugins_apply(
    request: ApplyRequestDto,
    on_event: tauri::ipc::Channel<PluginRunEvent>,
) -> Result<PluginRunDto, AppError> {
    let subject = format!("{}|{}", request.profile, request.plugins.join(","));
    let control = dsh_plugins::RunControl::new();
    let activity = begin_run_activity("DSH 插件安装", &control);
    let mirror = Arc::clone(&activity);
    let outcome = crate::blocking::run({
        let control = control.clone();
        move || {
            let mut emit = |event: PluginRunEvent| {
                mirror.progress(Some(event.progress));
                if event.kind == "phase" && !event.message.is_empty() {
                    mirror.detail(format!("{} · {}", phase_label(&event.phase), event.message));
                }
                on_event.send(event.clone()).is_ok()
            };
            dsh_plugins::apply(request, &control, &mut emit)
        }
    })
    .await;
    let verdict = match &outcome {
        Ok(inner) => inner.as_ref(),
        Err(error) => Err(error),
    };
    finish_run_activity(activity, verdict);
    let res = outcome.map_err(AppError::Internal)?;
    match &res {
        Ok(run) => audit_command_ok(
            "dsh_plugins_apply",
            json!({ "subject": subject, "ok": run.ok, "cancelled": run.cancelled, "snapshot": run.snapshot }),
        ),
        Err(err) => audit_command_err("dsh_plugins_apply", json!({ "subject": subject }), err),
    }
    res.map_err(AppError::Internal)
}

/// 页面「取消安装」按钮：停止当前那次运行里所有命令的进程树。
#[tauri::command]
pub fn dsh_plugins_cancel() -> bool {
    dsh_plugins::cancel_active_run()
}

#[tauri::command]
pub fn dsh_plugins_rollback_token(profile: String, snapshot: String) -> String {
    dsh_plugins::rollback_confirm_token(&profile, &snapshot)
}

#[tauri::command]
pub async fn dsh_plugins_rollback(
    profile: String,
    snapshot: String,
    confirm_token: String,
    on_event: tauri::ipc::Channel<PluginRunEvent>,
) -> Result<PluginRunDto, AppError> {
    let control = dsh_plugins::RunControl::new();
    let activity = begin_run_activity("DSH 插件回滚", &control);
    let mirror = Arc::clone(&activity);
    let outcome = crate::blocking::run({
        let profile = profile.clone();
        let snapshot = snapshot.clone();
        let control = control.clone();
        move || {
            let mut emit = |event: PluginRunEvent| {
                mirror.progress(Some(event.progress));
                on_event.send(event.clone()).is_ok()
            };
            dsh_plugins::rollback(&profile, &snapshot, &confirm_token, &control, &mut emit)
        }
    })
    .await;
    let verdict = match &outcome {
        Ok(inner) => inner.as_ref(),
        Err(error) => Err(error),
    };
    finish_run_activity(activity, verdict);
    let res = outcome.map_err(AppError::Internal)?;
    match &res {
        Ok(run) => audit_command_ok(
            "dsh_plugins_rollback",
            json!({ "profile": profile, "snapshot": snapshot, "ok": run.ok }),
        ),
        Err(err) => audit_command_err(
            "dsh_plugins_rollback",
            json!({ "profile": profile, "snapshot": snapshot }),
            err,
        ),
    }
    res.map_err(AppError::Internal)
}

#[tauri::command]
pub fn dsh_plugins_snapshots(
    profile: Option<String>,
) -> Result<Vec<RollbackCheckpointDto>, AppError> {
    dsh_plugins::snapshots(profile.as_deref()).map_err(AppError::Io)
}

#[tauri::command]
pub fn dsh_plugins_home() -> String {
    dsh_plugins::dsh_home_display()
}
