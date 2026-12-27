use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok, audit_command_result, audit_log};
use crate::config;
use crate::dto::CliTenantSummary;
use crate::ec2;
use crate::ec2::{InstanceDetail, InstanceRow};
use crate::paths::ec2_config_path;
use serde::Serialize;

#[derive(Debug, Serialize, specta::Type)]
pub struct Ec2TenantSummaryDto {
    pub tenant_id: String,
    pub aws: Ec2TenantAwsSummaryDto,
    pub machines: Vec<crate::ec2_model::MachineDto>,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct Ec2TenantAwsSummaryDto {
    pub alias: String,
    pub region: String,
}

fn tenant_summary(tenant: crate::ec2_model::TenantDto) -> Ec2TenantSummaryDto {
    Ec2TenantSummaryDto {
        tenant_id: tenant.tenant_id,
        aws: Ec2TenantAwsSummaryDto {
            alias: tenant.aws.alias,
            region: tenant.aws.region,
        },
        machines: tenant.machines,
    }
}

#[tauri::command]
pub fn load_ec2_config() -> Result<Vec<Ec2TenantSummaryDto>, crate::error::AppError> {
    load_ec2_config_cmd_inner().map_err(crate::error::AppError::Network)
}
fn load_ec2_config_cmd_inner() -> Result<Vec<Ec2TenantSummaryDto>, String> {
    config::load_ec2_config(&ec2_config_path())
        .map(|tenants| tenants.into_iter().map(tenant_summary).collect())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_ec2_instance_detail(
    tenant_id: String,
    instance_id: String,
) -> Result<InstanceDetail, crate::error::AppError> {
    get_ec2_instance_detail_cmd_inner(tenant_id, instance_id)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn get_ec2_instance_detail_cmd_inner(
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
pub async fn list_ec2_instances(
    tenant_id: String,
) -> Result<Vec<InstanceRow>, crate::error::AppError> {
    list_ec2_instances_cmd_inner(tenant_id)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn list_ec2_instances_cmd_inner(tenant_id: String) -> Result<Vec<InstanceRow>, String> {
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
pub async fn start_ec2_instance(
    tenant_id: String,
    instance_id: String,
) -> Result<(), crate::error::AppError> {
    start_ec2_instance_cmd_inner(tenant_id, instance_id)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn start_ec2_instance_cmd_inner(
    tenant_id: String,
    instance_id: String,
) -> Result<(), String> {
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
) -> Result<(), crate::error::AppError> {
    stop_ec2_instance_cmd_inner(tenant_id, instance_id, force)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn stop_ec2_instance_cmd_inner(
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
pub async fn reboot_ec2_instance(
    tenant_id: String,
    instance_id: String,
) -> Result<(), crate::error::AppError> {
    reboot_ec2_instance_cmd_inner(tenant_id, instance_id)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn reboot_ec2_instance_cmd_inner(
    tenant_id: String,
    instance_id: String,
) -> Result<(), String> {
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

#[cfg(test)]
mod summary_tests {
    use super::*;

    #[test]
    fn renderer_tenant_summary_never_serializes_credentials() {
        let summary = tenant_summary(crate::ec2_model::TenantDto {
            tenant_id: "tenant-a".into(),
            aws: crate::ec2_model::AwsCredsDto {
                alias: "prod".into(),
                region: "us-east-1".into(),
                access_key_id: "AKIA-SENTINEL".into(),
                secret_access_key: "SECRET-SENTINEL".into(),
                session_token: Some("SESSION-SENTINEL".into()),
            },
            machines: vec![],
        });
        let json = serde_json::to_string(&summary).unwrap();
        assert!(json.contains("prod"));
        assert!(json.contains("us-east-1"));
        assert!(!json.contains("AKIA-SENTINEL"));
        assert!(!json.contains("SECRET-SENTINEL"));
        assert!(!json.contains("SESSION-SENTINEL"));
    }
}
