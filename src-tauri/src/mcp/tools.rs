use crate::audit::mcp_audit_log;
use crate::config;
use crate::ec2::{
    list_ec2_instances_impl, reboot_ec2_instance_impl, start_ec2_instance_impl,
    stop_ec2_instance_impl, InstanceRow,
};
use crate::ec2_model::TenantDto;
use crate::env;
use crate::network;
use crate::paths::{ec2_config_path, env_config_path, network_config_path, proxy_config_path};
use crate::proxy;
use crate::toolchain::{self, install_node_tool, install_python_tool, nvm_list_status, nvm_use};
use crate::GeneralSettings;
use serde_json::json;

/// 处理 tools/call：根据 name 和 arguments 调用实际逻辑，返回 content 文本或错误
pub(super) async fn handle_tools_call(
    name: &str,
    args: &serde_json::Value,
    settings: &GeneralSettings,
) -> Result<String, String> {
    let enabled: std::collections::HashSet<String> = crate::effective_mcp_tool_ids(settings)
        .into_iter()
        .collect();
    if !enabled.contains(name) {
        return Err(format!("工具未暴露: {}", name));
    };

    let obj = args.as_object().ok_or("arguments 必须为对象")?;
    let get = |k: &str| obj.get(k).and_then(|v| v.as_str()).map(String::from);

    let result = match name {
        "ec2_list_tenants" => {
            let path = ec2_config_path();
            let tenants = config::load_ec2_config(&path).map_err(|e| e.to_string())?;
            let list: Vec<serde_json::Value> = tenants
                .iter()
                .map(|t: &TenantDto| {
                    json!({
                        "tenant_id": t.tenant_id,
                        "alias": t.aws.alias,
                        "region": t.aws.region,
                        "machine_count": t.machines.len()
                    })
                })
                .collect();
            Ok(serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".to_string()))
        }
        "ec2_list_instances" => {
            let tenant_id = get("tenant_id").ok_or("缺少 tenant_id")?;
            let rows = list_ec2_instances_impl(tenant_id).await?;
            let list: Vec<serde_json::Value> = rows
                .iter()
                .map(|r: &InstanceRow| {
                    json!({
                        "key": r.key,
                        "id": r.id,
                        "alias": r.alias,
                        "type": r.instance_type,
                        "state": r.state,
                        "ip": r.ip
                    })
                })
                .collect();
            Ok(serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".to_string()))
        }
        "ec2_start_instance" => {
            let tenant_id = get("tenant_id").ok_or("缺少 tenant_id")?;
            let instance_id = get("instance_id").ok_or("缺少 instance_id")?;
            start_ec2_instance_impl(tenant_id, instance_id).await?;
            Ok("已发送开机请求".to_string())
        }
        "ec2_stop_instance" => {
            let tenant_id = get("tenant_id").ok_or("缺少 tenant_id")?;
            let instance_id = get("instance_id").ok_or("缺少 instance_id")?;
            let force = obj.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
            stop_ec2_instance_impl(tenant_id, instance_id, force).await?;
            Ok("已发送关机请求".to_string())
        }
        "ec2_reboot_instance" => {
            let tenant_id = get("tenant_id").ok_or("缺少 tenant_id")?;
            let instance_id = get("instance_id").ok_or("缺少 instance_id")?;
            reboot_ec2_instance_impl(tenant_id, instance_id).await?;
            Ok("已发送重启请求".to_string())
        }
        "network_list_interfaces" => {
            let list = network::list_network_interfaces().map_err(|e| e.to_string())?;
            Ok(serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".to_string()))
        }
        "network_list_profiles" => {
            let path = network_config_path();
            let cfg = network::load_network_config(&path).map_err(|e| e.to_string())?;
            let list: Vec<serde_json::Value> = cfg
                .profiles
                .iter()
                .map(|p| {
                    json!({
                        "profile_id": p.profile_id,
                        "name": p.name,
                        "mode": p.mode
                    })
                })
                .collect();
            Ok(serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".to_string()))
        }
        "network_apply_profile" => {
            let profile_id = get("profile_id").ok_or("缺少 profile_id")?;
            let interface = get("interface").ok_or("缺少 interface")?;
            let path = network_config_path();
            let msg = network::apply_profile(&path, &profile_id, Some(interface.as_str()));
            msg.map_err(|e| e.to_string())
        }
        "proxy_list_profiles" => {
            let path = proxy_config_path();
            let cfg = proxy::proxy_config_for_mcp(&path).map_err(|e| e.to_string())?;
            Ok(serde_json::to_string_pretty(&cfg).unwrap_or_else(|_| "{}".to_string()))
        }
        "proxy_apply" => {
            let server_profile_id = get("server_profile_id").ok_or("缺少 server_profile_id")?;
            let bypass_profile_ids = obj
                .get("bypass_profile_ids")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let bypass_local = obj
                .get("bypass_local")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let path = proxy_config_path();
            proxy::apply_proxy(&path, &server_profile_id, bypass_profile_ids, bypass_local)
                .map_err(|e| e.to_string())
        }
        "proxy_disable" => proxy::disable_proxy().map_err(|e| e.to_string()),
        "proxy_get_state" => {
            let state = proxy::get_current_proxy_state().map_err(|e| e.to_string())?;
            Ok(serde_json::to_string_pretty(&state).unwrap_or_else(|_| "{}".to_string()))
        }
        "env_list_profiles" => {
            let cfg = env::load_env_config(&env_config_path()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_string_pretty(&cfg).unwrap_or_else(|_| "{}".to_string()))
        }
        "env_get_state" => {
            let manager = get("manager");
            let states = env::get_env_states(&env_config_path()).map_err(|e| e.to_string())?;
            let filtered: Vec<_> = if let Some(m) = manager {
                states.into_iter().filter(|s| s.manager == m).collect()
            } else {
                states
            };
            Ok(serde_json::to_string_pretty(&filtered).unwrap_or_else(|_| "[]".to_string()))
        }
        "env_apply_profile" => {
            let manager = get("manager").ok_or("缺少 manager")?;
            let profile_id = get("profile_id").ok_or("缺少 profile_id")?;
            env::apply_env_profile(&env_config_path(), &manager, &profile_id)
                .map_err(|e| e.to_string())
        }
        "toolchain_node_detect" => {
            let project_dir = get("project_dir");
            let dto =
                toolchain::detect_node_ecosystem(project_dir.as_deref().map(std::path::Path::new));
            Ok(serde_json::to_string_pretty(&dto).unwrap_or_else(|_| "{}".to_string()))
        }
        "toolchain_python_detect" => {
            let project_dir = get("project_dir");
            let dto = toolchain::detect_python_ecosystem(
                project_dir.as_deref().map(std::path::Path::new),
            );
            Ok(serde_json::to_string_pretty(&dto).unwrap_or_else(|_| "{}".to_string()))
        }
        "toolchain_bun_detect" => {
            let project_dir = get("project_dir");
            let dto =
                toolchain::detect_bun_ecosystem(project_dir.as_deref().map(std::path::Path::new));
            Ok(serde_json::to_string_pretty(&dto).unwrap_or_else(|_| "{}".to_string()))
        }
        "toolchain_git_detect" => {
            let dto = toolchain::detect_git_ecosystem();
            Ok(serde_json::to_string_pretty(&dto).unwrap_or_else(|_| "{}".to_string()))
        }
        "toolchain_install" => {
            let ecosystem = get("ecosystem").ok_or("缺少 ecosystem")?;
            let tool = get("tool").ok_or("缺少 tool")?;
            let confirm = obj
                .get("confirm")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !confirm {
                return Err("安装类操作需要 confirm: true".to_string());
            }
            let dto = match ecosystem.as_str() {
                "node" => install_node_tool(&tool, None, true),
                "python" => install_python_tool(&tool, None, true),
                _ => return Err(format!("未知 ecosystem: {ecosystem}")),
            }?;
            Ok(serde_json::to_string_pretty(&dto).unwrap_or_else(|_| "{}".to_string()))
        }
        "toolchain_nvm_list" => {
            let dto = nvm_list_status();
            Ok(serde_json::to_string_pretty(&dto).unwrap_or_else(|_| "{}".to_string()))
        }
        "toolchain_nvm_use" => {
            let version = get("version").ok_or("缺少 version")?;
            let confirm = obj
                .get("confirm")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !confirm {
                return Err("nvm use 需要 confirm: true".to_string());
            }
            let dto = nvm_use(&version, None, true)?;
            Ok(serde_json::to_string_pretty(&dto).unwrap_or_else(|_| "{}".to_string()))
        }
        "sources_scan" => {
            let rows = crate::toolchain::workbench::sources::scan(get("project_dir"))?;
            Ok(serde_json::to_string_pretty(&rows).unwrap_or_else(|_| "[]".to_string()))
        }
        "sources_preview" => {
            let source = get("source").ok_or("缺少 source")?;
            let value = get("value").ok_or("缺少 value")?;
            let layers = obj
                .get("layers")
                .and_then(|value| value.as_array())
                .ok_or("缺少 layers")?
                .iter()
                .filter_map(|value| value.as_str().map(String::from))
                .collect::<Vec<_>>();
            let plan =
                crate::toolchain::workbench::sources::preview_config_layers(source, layers, value)?;
            Ok(serde_json::to_string_pretty(&plan).unwrap_or_else(|_| "{}".to_string()))
        }
        "sources_apply" => {
            let token = get("token").ok_or("缺少 token")?;
            crate::toolchain::workbench::sources::apply_config_layers(token)
        }
        "sources_backups" => {
            let rows = crate::toolchain::workbench::sources::backups()?;
            Ok(serde_json::to_string_pretty(&rows).unwrap_or_else(|_| "[]".to_string()))
        }
        "sources_restore" => {
            let backup_id = get("backup_id").ok_or("缺少 backup_id")?;
            let plan = crate::toolchain::workbench::sources::preview_restore(backup_id)?;
            let token = plan.token.clone();
            let message = crate::toolchain::workbench::sources::apply_config_layers(token)?;
            Ok(serde_json::to_string_pretty(&serde_json::json!({
                "plan": plan,
                "message": message,
            }))
            .unwrap_or_else(|_| "{}".to_string()))
        }
        _ => Err(format!("未知工具: {}", name)),
    };

    match &result {
        Ok(text) => {
            // 为避免日志过大，仅记录内容前 256 个字符
            let preview: String = text.chars().take(256).collect();
            mcp_audit_log(
                "tools_call",
                json!({
                    "name": name,
                    "arguments": args,
                    "status": "ok",
                    "result_preview": preview,
                }),
            );
        }
        Err(err) => {
            mcp_audit_log(
                "tools_call",
                json!({
                    "name": name,
                    "arguments": args,
                    "status": "error",
                    "error": err,
                }),
            );
        }
    }
    result
}
