use tauri::AppHandle;

use crate::ec2_ssh::{self, Binding, Preview, SyncResult};
use crate::error::AppError;

fn find(tenant_id: &str, machine_key: &str) -> Result<Binding, AppError> {
    ec2_ssh::load_bindings()
        .into_iter()
        .find(|entry| entry.tenant_id == tenant_id && entry.machine_key == machine_key)
        .ok_or_else(|| AppError::NotFound("这台机器还没有绑定 SSH 主机".to_string()))
}

#[tauri::command]
pub fn ec2_ssh_bindings() -> Vec<Binding> {
    ec2_ssh::load_bindings()
}

#[tauri::command]
pub fn ec2_ssh_bind(
    tenant_id: String,
    machine_key: String,
    instance_id: String,
    ssh_host: String,
    source: String,
    auto_sync: bool,
) -> Result<Binding, AppError> {
    // 重新绑定时保留上次同步的 IP 与时间，避免列表/待办把它当成新绑定。
    let previous = ec2_ssh::load_bindings()
        .into_iter()
        .find(|entry| entry.tenant_id == tenant_id && entry.machine_key == machine_key);
    let binding = Binding {
        tenant_id,
        machine_key,
        instance_id,
        ssh_host,
        source: if source == "private" {
            "private".to_string()
        } else {
            "public".to_string()
        },
        auto_sync,
        last_ip: previous
            .as_ref()
            .map(|entry| entry.last_ip.clone())
            .unwrap_or_default(),
        last_synced_at: previous.map(|entry| entry.last_synced_at).unwrap_or(0),
    };
    ec2_ssh::bind(binding.clone()).map_err(AppError::Io)?;
    Ok(binding)
}

#[tauri::command]
pub fn ec2_ssh_unbind(tenant_id: String, machine_key: String) -> Result<(), AppError> {
    ec2_ssh::unbind(&tenant_id, &machine_key).map_err(AppError::Io)
}

#[tauri::command]
pub async fn ec2_ssh_preview(tenant_id: String, machine_key: String) -> Result<Preview, AppError> {
    let binding = find(&tenant_id, &machine_key)?;
    ec2_ssh::preview_binding(&binding)
        .await
        .map_err(AppError::Network)
}

#[tauri::command]
pub async fn ec2_ssh_sync(
    app: AppHandle,
    tenant_id: String,
    machine_key: String,
) -> Result<SyncResult, AppError> {
    let binding = find(&tenant_id, &machine_key)?;
    let result = ec2_ssh::sync_binding(&binding).await;
    ec2_ssh::announce(&app, &binding, &result);
    Ok(result)
}

#[tauri::command]
pub async fn ec2_ssh_sync_all(app: AppHandle) -> Result<Vec<SyncResult>, AppError> {
    let pairs = ec2_ssh::sync_all().await;
    let mut results = Vec::new();
    for (binding, result) in pairs {
        ec2_ssh::announce(&app, &binding, &result);
        results.push(result);
    }
    Ok(results)
}

#[tauri::command]
pub fn ec2_ssh_create_host(
    host: String,
    host_name: String,
    user: String,
    port: Option<u16>,
    identity_file: String,
) -> Result<(), AppError> {
    ec2_ssh::create_host(&host, &host_name, &user, port, &identity_file).map_err(AppError::Io)
}

#[tauri::command]
pub fn ec2_ssh_known_hosts_stale(ip: String) -> bool {
    ec2_ssh::known_hosts_has_ip(&ip)
}

#[tauri::command]
pub fn ec2_ssh_known_hosts_clean(ip: String) -> Result<usize, AppError> {
    ec2_ssh::clean_known_hosts(&ip).map_err(AppError::Io)
}

#[tauri::command]
pub fn ec2_ssh_watch_start(
    app: AppHandle,
    tenant_id: String,
    machine_key: String,
) -> Result<(), AppError> {
    ec2_ssh::watch_after_start(app, tenant_id, machine_key);
    Ok(())
}
