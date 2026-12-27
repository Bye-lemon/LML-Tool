//! EC2 客户端、DTO 与供 Tauri / MCP 共用的异步实现

use aws_credential_types::Credentials;
use aws_sdk_ec2::config::{Builder as Ec2ConfigBuilder, Region};
use aws_sdk_ec2::error::ProvideErrorMetadata;
use aws_sdk_ec2::Client as Ec2Client;
use aws_smithy_http_client::{tls, Builder as HttpBuilder};
use serde::Serialize;
use std::sync::OnceLock;

use crate::config;
use crate::ec2_model::{MachineDto, TenantDto};
use crate::paths::ec2_config_path;
use std::collections::{HashMap, HashSet};
use std::future::Future;

/// 使用 rustls-aws-lc 的 HTTPS 客户端（与 reqwest 共用同一套加密后端）
fn ec2_http_client() -> &'static aws_smithy_runtime_api::client::http::SharedHttpClient {
    static CLIENT: OnceLock<aws_smithy_runtime_api::client::http::SharedHttpClient> =
        OnceLock::new();
    CLIENT.get_or_init(|| {
        HttpBuilder::new()
            .tls_provider(tls::Provider::Rustls(
                tls::rustls_provider::CryptoMode::AwsLc,
            ))
            .build_https()
    })
}

/// 将 EC2 操作错误转为用户可读字符串（优先使用 AWS 返回的 code + message）
fn ec2_op_error_msg(e: impl ProvideErrorMetadata + std::fmt::Display) -> String {
    let meta = e.meta();
    let code = meta.code().unwrap_or("Error");
    match meta.message() {
        Some(msg) => format!("{}: {}", code, msg),
        None => e.to_string(),
    }
}

#[derive(Debug, Serialize, specta::Type)]
pub struct InstanceRow {
    /// 配置中的机器键（同一租户内唯一；实例 id 可能重复）
    pub key: String,
    pub id: String,
    pub alias: String,
    #[serde(rename = "type")]
    pub instance_type: String,
    pub state: String,
    pub ip: String,
    /// 私网地址始终单独给出，绑定选择「私有 IP」时不用再逐台查详情。
    #[serde(rename = "privateIp")]
    pub private_ip: String,
}

/// EC2 实例详情（用于详情弹窗）
#[derive(Debug, Serialize, specta::Type)]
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
    list_configured_instances(&tenant.machines, |ids| async {
        let out = client
            .describe_instances()
            .set_instance_ids(Some(ids))
            .send()
            .await
            .map_err(ec2_op_error_msg)?;
        Ok(out
            .reservations()
            .iter()
            .flat_map(|r| r.instances().iter().cloned())
            .collect())
    })
    .await
}

/// Resolve configured resources before constructing a client or sending requests.
fn configured_machine<'a>(
    tenant: &'a TenantDto,
    instance_id: &str,
) -> Result<&'a MachineDto, String> {
    tenant
        .machines
        .iter()
        .find(|m| m.id == instance_id)
        .ok_or_else(|| "实例不在配置中".to_string())
}

/// Injected transport keeps failure and deduplication tests entirely offline.
async fn list_configured_instances<F, Fut>(
    machines: &[MachineDto],
    mut describe: F,
) -> Result<Vec<InstanceRow>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: Future<Output = Result<Vec<aws_sdk_ec2::types::Instance>, String>>,
{
    let mut seen = HashSet::new();
    let ids: Vec<String> = machines
        .iter()
        .filter(|m| seen.insert(m.id.clone()))
        .map(|m| m.id.clone())
        .collect();
    let mut instances = HashMap::new();
    for chunk in ids.chunks(100) {
        for instance in describe(chunk.to_vec()).await? {
            if let Some(id) = instance.instance_id() {
                instances.insert(id.to_string(), instance);
            }
        }
    }
    machines
        .iter()
        .map(|m| {
            let i = instances
                .get(&m.id)
                .ok_or_else(|| format!("未找到配置中的实例：{}", m.id))?;
            Ok(InstanceRow {
                key: m.key.clone(),
                id: m.id.clone(),
                alias: m.alias.clone(),
                state: i
                    .state()
                    .and_then(|s| s.name())
                    .map(instance_state_name)
                    .unwrap_or_else(|| "unknown".to_string()),
                instance_type: i
                    .instance_type()
                    .map(|t| normalize_instance_type(t.as_str()))
                    .unwrap_or_else(|| "-".to_string()),
                ip: i
                    .public_ip_address()
                    .or_else(|| i.private_ip_address())
                    .unwrap_or("-")
                    .to_string(),
                private_ip: i.private_ip_address().unwrap_or("-").to_string(),
            })
        })
        .collect()
}

fn instance_state_name(name: &aws_sdk_ec2::types::InstanceStateName) -> String {
    // 避免 Debug 格式（可能带引号/变体包装）导致前端状态判断失败
    name.as_str().to_lowercase()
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
    let machine = configured_machine(tenant, &instance_id)?;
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
    configured_machine(tenant, &instance_id)?;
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
    configured_machine(tenant, &instance_id)?;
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
    configured_machine(tenant, &instance_id)?;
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
    use super::*;

    fn machine(id: &str, key: &str) -> MachineDto {
        MachineDto {
            id: id.into(),
            key: key.into(),
            alias: key.into(),
        }
    }

    #[test]
    fn configured_scope_rejects_unknown_and_cross_tenant_instances() {
        let tenant = TenantDto {
            tenant_id: "test".into(),
            aws: crate::ec2_model::AwsCredsDto {
                alias: "test".into(),
                region: "test".into(),
                access_key_id: String::new(),
                secret_access_key: String::new(),
                session_token: None,
            },
            machines: vec![machine("i-allowed", "one")],
        };
        assert!(configured_machine(&tenant, "i-allowed").is_ok());
        assert_eq!(
            configured_machine(&tenant, "i-other").unwrap_err(),
            "实例不在配置中"
        );
        assert!(configured_machine(&tenant, "").is_err());
    }

    #[tokio::test]
    async fn list_propagates_mock_permission_and_network_errors() {
        for message in ["UnauthorizedOperation: denied", "dispatch failure: timeout"] {
            let result = list_configured_instances(&[machine("i-one", "one")], |_| {
                std::future::ready(Err(message.to_string()))
            })
            .await;
            assert_eq!(result.unwrap_err(), message);
        }
    }

    #[tokio::test]
    async fn list_deduplicates_requests_and_preserves_configured_aliases() {
        let machines = vec![machine("i-one", "first"), machine("i-one", "second")];
        let rows = list_configured_instances(&machines, |ids| {
            assert_eq!(ids, vec!["i-one"]);
            std::future::ready(Ok(vec![aws_sdk_ec2::types::Instance::builder()
                .instance_id("i-one")
                .private_ip_address("10.0.0.1")
                .instance_type(aws_sdk_ec2::types::InstanceType::T3Micro)
                .state(
                    aws_sdk_ec2::types::InstanceState::builder()
                        .name(aws_sdk_ec2::types::InstanceStateName::Running)
                        .build(),
                )
                .build()]))
        })
        .await
        .unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].key, "first");
        assert_eq!(rows[1].key, "second");
        assert_eq!(rows[0].state, "running");
        assert_eq!(rows[0].instance_type, "t3.micro");
        assert_eq!(rows[0].ip, "10.0.0.1");
    }

    #[tokio::test]
    async fn list_reports_missing_instances_instead_of_unknown_rows() {
        let result = list_configured_instances(&[machine("i-missing", "one")], |_| {
            std::future::ready(Ok(vec![]))
        })
        .await;
        assert!(result.unwrap_err().contains("i-missing"));
    }

    #[tokio::test]
    async fn empty_config_never_calls_transport() {
        let rows = list_configured_instances(&[], |_| {
            panic!("empty config must not query all AWS instances");
            #[allow(unreachable_code)]
            std::future::ready(Ok(vec![]))
        })
        .await
        .unwrap();
        assert!(rows.is_empty());
    }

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
