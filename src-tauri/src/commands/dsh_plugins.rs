//! DSH 插件更新的 Tauri 命令层：薄封装，业务在 crate::dsh_plugins。

use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::dsh_plugins::{
    self, ApplyRequestDto, PluginInventoryDto, PluginPlanDto, PluginRunDto, PluginRunEvent,
    PluginUpdateSettings, PluginVersionDto, RollbackCheckpointDto, RuntimeProcessDto,
};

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
) -> Result<PluginUpdateSettings, String> {
    let res = dsh_plugins::save_settings_confirmed(settings, &confirm_token);
    match &res {
        Ok(_) => audit_command_ok("dsh_plugins_save_settings", json!({})),
        Err(err) => audit_command_err("dsh_plugins_save_settings", json!({}), err),
    }
    res
}

#[tauri::command]
pub async fn dsh_plugins_inventory(profile: Option<String>) -> Result<PluginInventoryDto, String> {
    dsh_plugins::inventory(profile.as_deref()).await
}

#[tauri::command]
pub async fn dsh_plugins_versions(
    profile: Option<String>,
    name: String,
    installed: String,
    min_release_age_hours: f64,
) -> Result<Vec<PluginVersionDto>, String> {
    dsh_plugins::versions(profile.as_deref(), &name, &installed, min_release_age_hours).await
}

#[tauri::command]
pub async fn dsh_plugins_plan(
    request: dsh_plugins::PlanRequestDto,
) -> Result<PluginPlanDto, String> {
    dsh_plugins::plan(request).await
}

#[tauri::command]
pub async fn dsh_plugins_processes(
    profile: Option<String>,
) -> Result<Vec<RuntimeProcessDto>, String> {
    dsh_plugins::running_processes(profile.as_deref())
}

#[tauri::command]
pub async fn dsh_plugins_apply_token(
    profile: String,
    plugins: Vec<String>,
) -> Result<String, String> {
    // 令牌按 apply 实际安装的规范化列表生成；规范化要读清单（会查 registry），放到阻塞线程。
    crate::blocking::run(move || dsh_plugins::apply_confirm_token(&profile, &plugins)).await?
}

#[tauri::command]
pub async fn dsh_plugins_apply(
    request: ApplyRequestDto,
    on_event: tauri::ipc::Channel<PluginRunEvent>,
) -> Result<PluginRunDto, String> {
    let subject = format!("{}|{}", request.profile, request.plugins.join(","));
    let res = crate::blocking::run({
        move || {
            let mut emit = |event: PluginRunEvent| on_event.send(event.clone()).is_ok();
            dsh_plugins::apply(request, &mut emit)
        }
    })
    .await?;
    match &res {
        Ok(run) => audit_command_ok(
            "dsh_plugins_apply",
            json!({ "subject": subject, "ok": run.ok, "snapshot": run.snapshot }),
        ),
        Err(err) => audit_command_err("dsh_plugins_apply", json!({ "subject": subject }), err),
    }
    res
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
) -> Result<PluginRunDto, String> {
    let res = crate::blocking::run({
        let profile = profile.clone();
        let snapshot = snapshot.clone();
        move || {
            let mut emit = |event: PluginRunEvent| on_event.send(event.clone()).is_ok();
            dsh_plugins::rollback(&profile, &snapshot, &confirm_token, &mut emit)
        }
    })
    .await?;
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
    res
}

#[tauri::command]
pub fn dsh_plugins_snapshots(
    profile: Option<String>,
) -> Result<Vec<RollbackCheckpointDto>, String> {
    dsh_plugins::snapshots(profile.as_deref())
}

#[tauri::command]
pub fn dsh_plugins_home() -> String {
    dsh_plugins::dsh_home_display()
}
