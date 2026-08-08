//! EC2 客户端、DTO 与供 Tauri / MCP 共用的异步实现

use aws_credential_types::Credentials;
use aws_sdk_ec2::config::{Builder as Ec2ConfigBuilder, Region};
use aws_sdk_ec2::error::ProvideErrorMetadata;
use aws_sdk_ec2::Client as Ec2Client;
use aws_smithy_http_client::{tls, Builder as HttpBuilder};
use serde::Serialize;
use std::sync::OnceLock;

use crate::config;
use crate::paths::ec2_config_path;

/// 使用 rustls-ring 的 HTTPS 客户端（避免 Windows 上编译 aws-lc-sys）
fn ec2_http_client() -> &'static aws_smithy_runtime_api::client::http::SharedHttpClient {
    static CLIENT: OnceLock<aws_smithy_runtime_api::client::http::SharedHttpClient> =
        OnceLock::new();
    CLIENT.get_or_init(|| {
        HttpBuilder::new()
            .tls_provider(tls::Provider::Rustls(
                tls::rustls_provider::CryptoMode::Ring,
            ))
            .build_https()
    })
}

/// 将 EC2 操作错误转为用户可读字符串（优先使用 AWS 返回的 code + message）
fn ec2_op_error_msg(e: impl ProvideErrorMetadata + std::fmt::Display) -> String {
    let meta = e.meta();
    let code = meta.code().unwrap_or("Error");
    let msg = meta.message().unwrap_or("未知错误");
    format!("{}: {}", code, msg)
}

#[derive(Debug, Serialize)]
pub struct InstanceRow {
    /// 配置中的机器键（同一租户内唯一；实例 id 可能重复）
    pub key: String,
    pub id: String,
    pub alias: String,
    #[serde(rename = "type")]
    pub instance_type: String,
    pub state: String,
    pub ip: String,
}

/// EC2 实例详情（用于详情弹窗）
#[derive(Debug, Serialize)]
pub struct InstanceDetail {
    pub id: String,
    pub alias: String,
    #[serde(rename = "type")]
    pub instance_type: String,
    pub state: String,
    pub public_ip: String,
    pub private_ip: String,
    pub security_groups: Vec<String>,
    pub availability_zone: String,
}

/// 供 MCP 与 Tauri 共用的 EC2 实例列表实现
pub(crate) async fn list_ec2_instances_impl(tenant_id: String) -> Result<Vec<InstanceRow>, String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let region = Region::new(tenant.aws.region.clone());
    let cfg = Ec2ConfigBuilder::default()
        .region(region)
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    let mut rows = Vec::new();
    for m in &tenant.machines {
        let state = describe_instance_state(&client, &m.id)
            .await
            .unwrap_or_else(|| "unknown".to_string());
        let (itype, ip) = describe_instance_info(&client, &m.id)
            .await
            .unwrap_or(("-".to_string(), "-".to_string()));
        rows.push(InstanceRow {
            key: m.key.clone(),
            id: m.id.clone(),
            alias: m.alias.clone(),
            instance_type: itype,
            state,
            ip,
        });
    }
    Ok(rows)
}

fn instance_state_name(name: &aws_sdk_ec2::types::InstanceStateName) -> String {
    // 避免 Debug 格式（可能带引号/变体包装）导致前端状态判断失败
    name.as_str().to_lowercase()
}

async fn describe_instance_state(client: &Ec2Client, instance_id: &str) -> Option<String> {
    let out = client
        .describe_instances()
        .instance_ids(instance_id)
        .send()
        .await
        .ok()?;
    for r in out.reservations() {
        if let Some(i) = r.instances().first() {
            let name = i
                .state()
                .and_then(|s| s.name())
                .map(instance_state_name);
            return Some(name.unwrap_or_else(|| "unknown".to_string()));
        }
    }
    None
}

/// 规范化实例类型显示：小写、下划线改点，无点时在尺寸后缀前插入点（如 c32xlarge -> c3.2xlarge）
pub(crate) fn normalize_instance_type(s: &str) -> String {
    let s = s.to_lowercase().replace('_', ".");
    if s.contains('.') {
        return s;
    }
    const SUFFIXES: &[&str] = &[
        "8xlarge", "4xlarge", "2xlarge", "xlarge", "large", "medium", "small", "micro", "nano",
        "metal",
    ];
    for suffix in SUFFIXES {
        if let Some(rest) = s.strip_suffix(suffix) {
            if rest.is_empty() {
                return s;
            }
            return format!("{}.{}", rest, suffix);
        }
    }
    s
}

async fn describe_instance_info(client: &Ec2Client, instance_id: &str) -> Option<(String, String)> {
    let out = client
        .describe_instances()
        .instance_ids(instance_id)
        .send()
        .await
        .ok()?;
    for r in out.reservations() {
        if let Some(i) = r.instances().first() {
            let itype = i
                .instance_type()
                .map(|t| normalize_instance_type(&format!("{t:?}")))
                .unwrap_or_else(|| "-".to_string());
            let ip = i
                .public_ip_address()
                .map(|s| s.to_string())
                .or_else(|| i.private_ip_address().map(|s| s.to_string()))
                .unwrap_or_else(|| "-".to_string());
            return Some((itype, ip));
        }
    }
    None
}

/// 获取 EC2 实例详情（内部 IP、安全组、可用区等）
pub(crate) async fn get_ec2_instance_detail_impl(
    tenant_id: String,
    instance_id: String,
) -> Result<InstanceDetail, String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let machine = tenant
        .machines
        .iter()
        .find(|m| m.id == instance_id)
        .ok_or_else(|| "实例不在配置中".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let region = Region::new(tenant.aws.region.clone());
    let cfg = Ec2ConfigBuilder::default()
        .region(region)
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    let out = client
        .describe_instances()
        .instance_ids(&instance_id)
        .send()
        .await
        .map_err(ec2_op_error_msg)?;
    for r in out.reservations() {
        if let Some(i) = r.instances().first() {
            let state = i
                .state()
                .and_then(|s| s.name())
                .map(instance_state_name)
                .unwrap_or_else(|| "unknown".to_string());
            let itype = i
                .instance_type()
                .map(|t| normalize_instance_type(&format!("{t:?}")))
                .unwrap_or_else(|| "-".to_string());
            let public_ip = i
                .public_ip_address()
                .map(|s| s.to_string())
                .unwrap_or_else(|| "-".to_string());
            let private_ip = i
                .private_ip_address()
                .map(|s| s.to_string())
                .unwrap_or_else(|| "-".to_string());
            let security_groups: Vec<String> = i
                .security_groups()
                .iter()
                .filter_map(|g| g.group_name().or_else(|| g.group_id()).map(String::from))
                .collect();
            let availability_zone = i
                .placement()
                .and_then(|p| p.availability_zone().map(String::from))
                .unwrap_or_else(|| "-".to_string());
            return Ok(InstanceDetail {
                id: instance_id,
                alias: machine.alias.clone(),
                instance_type: itype,
                state,
                public_ip,
                private_ip,
                security_groups,
                availability_zone,
            });
        }
    }
    Err("未找到实例".to_string())
}

/// 供 MCP 与 Tauri 共用的 EC2 开机实现
pub(crate) async fn start_ec2_instance_impl(
    tenant_id: String,
    instance_id: String,
) -> Result<(), String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let cfg = Ec2ConfigBuilder::default()
        .region(Region::new(tenant.aws.region.clone()))
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    client
        .start_instances()
        .instance_ids(&instance_id)
        .send()
        .await
        .map_err(ec2_op_error_msg)?;
    Ok(())
}

/// 供 MCP 与 Tauri 共用的 EC2 关机实现
pub(crate) async fn stop_ec2_instance_impl(
    tenant_id: String,
    instance_id: String,
    force: bool,
) -> Result<(), String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let cfg = Ec2ConfigBuilder::default()
        .region(Region::new(tenant.aws.region.clone()))
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    client
        .stop_instances()
        .instance_ids(&instance_id)
        .force(force)
        .send()
        .await
        .map_err(ec2_op_error_msg)?;
    Ok(())
}

/// 供 MCP 与 Tauri 共用的 EC2 重启实现
pub(crate) async fn reboot_ec2_instance_impl(
    tenant_id: String,
    instance_id: String,
) -> Result<(), String> {
    let path = ec2_config_path();
    let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
    let tenant = tenants
        .iter()
        .find(|t| t.tenant_id == tenant_id)
        .ok_or_else(|| "租户不存在".to_string())?;
    let creds = Credentials::new(
        &tenant.aws.access_key_id,
        &tenant.aws.secret_access_key,
        tenant.aws.session_token.clone(),
        None,
        "lml-tool-ec2",
    );
    let cfg = Ec2ConfigBuilder::default()
        .region(Region::new(tenant.aws.region.clone()))
        .credentials_provider(creds)
        .http_client(ec2_http_client().clone())
        .build();
    let client = Ec2Client::from_conf(cfg);
    client
        .reboot_instances()
        .instance_ids(&instance_id)
        .send()
        .await
        .map_err(ec2_op_error_msg)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::normalize_instance_type;

    #[test]
    fn normalize_instance_type_keeps_dots() {
        assert_eq!(normalize_instance_type("t3.xlarge"), "t3.xlarge");
        assert_eq!(normalize_instance_type("T3_XLARGE"), "t3.xlarge");
    }

    #[test]
    fn normalize_instance_type_inserts_dot_before_size_suffix() {
        assert_eq!(normalize_instance_type("c32xlarge"), "c3.2xlarge");
        assert_eq!(normalize_instance_type("t3xlarge"), "t3.xlarge");
    }
}
