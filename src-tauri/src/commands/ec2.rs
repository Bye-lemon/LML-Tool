use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok, audit_command_result, audit_log};
use crate::config;
use crate::dto::CliTenantSummary;
use crate::ec2;
use crate::ec2::{InstanceDetail, InstanceRow};
use crate::paths::ec2_config_path;

#[tauri::command]
pub fn load_ec2_config() -> Result<Vec<crate::ec2_model::TenantDto>, String> {
    config::load_ec2_config(&ec2_config_path()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_ec2_instance_detail(
    tenant_id: String,
    instance_id: String,
) -> Result<InstanceDetail, String> {
    let res = ec2::get_ec2_instance_detail_impl(tenant_id.clone(), instance_id.clone()).await;
    if res.is_ok() {
        audit_log(
            "get_ec2_instance_detail",
            json!({
                "tenant_id": tenant_id,
                "instance_id": instance_id,
                "status": "ok",
            }),
        );
    }
    res
}

#[tauri::command]
pub async fn list_ec2_instances(tenant_id: String) -> Result<Vec<InstanceRow>, String> {
    let res = ec2::list_ec2_instances_impl(tenant_id.clone()).await;
    match &res {
        Ok(rows) => audit_command_ok(
            "list_ec2_instances",
            json!({
                "tenant_id": tenant_id,
                "instance_count": rows.len(),
            }),
        ),
        Err(err) => audit_command_err("list_ec2_instances", json!({ "tenant_id": tenant_id }), err),
    }
    res
}

#[tauri::command]
pub async fn start_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    audit_command_result(
        "start_ec2_instance",
        json!({
            "tenant_id": tenant_id,
            "instance_id": instance_id,
        }),
        ec2::start_ec2_instance_impl(tenant_id.clone(), instance_id.clone()).await,
    )
}

#[tauri::command]
pub async fn stop_ec2_instance(
    tenant_id: String,
    instance_id: String,
    force: bool,
) -> Result<(), String> {
    audit_command_result(
        "stop_ec2_instance",
        json!({
            "tenant_id": tenant_id,
            "instance_id": instance_id,
            "force": force,
        }),
        ec2::stop_ec2_instance_impl(tenant_id.clone(), instance_id.clone(), force).await,
    )
}

#[tauri::command]
pub async fn reboot_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    audit_command_result(
        "reboot_ec2_instance",
        json!({
            "tenant_id": tenant_id,
            "instance_id": instance_id,
        }),
        ec2::reboot_ec2_instance_impl(tenant_id.clone(), instance_id.clone()).await,
    )
}

pub fn cli_load_ec2_tenants() -> Result<Vec<CliTenantSummary>, String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    Ok(tenants
        .into_iter()
        .map(|t| CliTenantSummary {
            tenant_id: t.tenant_id,
            alias: t.aws.alias,
            region: t.aws.region,
            machine_count: t.machines.len(),
        })
        .collect())
}

pub async fn cli_list_ec2_instances(tenant_id: String) -> Result<Vec<InstanceRow>, String> {
    ec2::list_ec2_instances_impl(tenant_id).await
}

pub async fn cli_start_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    ec2::start_ec2_instance_impl(tenant_id, instance_id).await
}

pub async fn cli_stop_ec2_instance(
    tenant_id: String,
    instance_id: String,
    force: bool,
) -> Result<(), String> {
    ec2::stop_ec2_instance_impl(tenant_id, instance_id, force).await
}

pub async fn cli_reboot_ec2_instance(tenant_id: String, instance_id: String) -> Result<(), String> {
    ec2::reboot_ec2_instance_impl(tenant_id, instance_id).await
}
