//! MCP (Model Context Protocol) 服务：在指定端口提供 HTTP JSON-RPC，对外暴露 EC2、网卡、代理、环境变量等工具。

pub mod catalog;

pub use catalog::{ec2_tool_ids, network_tool_ids, proxy_tool_ids, ALL_MCP_TOOL_IDS};

use crate::audit::mcp_audit_log;
use crate::config;
use crate::ec2::{
    list_ec2_instances_impl, reboot_ec2_instance_impl, start_ec2_instance_impl,
    stop_ec2_instance_impl, InstanceRow,
};
use crate::ec2_model::TenantDto;
use crate::env;
use crate::mirrors;
use crate::network;
use crate::paths::{ec2_config_path, env_config_path, network_config_path, proxy_config_path};
use crate::proxy;
use crate::toolchain::{self, install_node_tool, install_python_tool, nvm_list_status, nvm_use};
use crate::GeneralSettings;
use httparse::{Request, Status};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

/// MCP 工具定义（与协议一致）
#[derive(Debug, Serialize)]
struct McpTool {
    name: String,
    description: String,
    input_schema: serde_json::Value,
}

/// JSON-RPC 请求
#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    #[allow(dead_code)]
    jsonrpc: Option<String>,
    id: Option<serde_json::Value>,
    method: String,
    params: Option<serde_json::Value>,
}

/// 所有工具定义（名称 + 描述 + schema），按 ID 过滤后对外暴露
fn all_tools_definitions() -> Vec<McpTool> {
    catalog::tool_specs()
        .iter()
        .map(|spec| McpTool {
            name: spec.id.to_string(),
            description: spec.description.to_string(),
            input_schema: catalog::input_schema_for(spec.id),
        })
        .collect()
}

/// 构建当前设置下对外暴露的 MCP 工具列表（按 mcp_tool_ids 或旧版三开关过滤）
fn build_tools_list(settings: &GeneralSettings) -> Vec<McpTool> {
    let enabled: std::collections::HashSet<String> = crate::effective_mcp_tool_ids(settings)
        .into_iter()
        .collect();
    all_tools_definitions()
        .into_iter()
        .filter(|t| enabled.contains(&t.name))
        .collect()
}

/// 将 MCP 协议中的 tool 格式化为协议要求的 schema（name, description, inputSchema）
fn tools_to_protocol(settings: &GeneralSettings) -> Vec<serde_json::Value> {
    build_tools_list(settings)
        .into_iter()
        .map(|t| {
            json!({
                "name": t.name,
                "description": t.description,
                "inputSchema": t.input_schema
            })
        })
        .collect()
}

/// 处理 tools/call：根据 name 和 arguments 调用实际逻辑，返回 content 文本或错误
async fn handle_tools_call(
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
            let cfg = proxy::load_proxy_config(&path).map_err(|e| e.to_string())?;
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
        "mirrors_scan" => {
            let project_dir = get("project_dir");
            let dir = project_dir.map(std::path::PathBuf::from);
            let rows = mirrors::scan_all_mirrors(dir)?;
            Ok(serde_json::to_string_pretty(&rows).unwrap_or_else(|_| "[]".to_string()))
        }
        "mirrors_config_status" => {
            let status = mirrors::check_mirrors_config()?;
            Ok(serde_json::to_string_pretty(&status).unwrap_or_else(|_| "{}".to_string()))
        }
        "mirrors_list_backups" => {
            let ecosystem = get("ecosystem");
            let rows = mirrors::list_mirror_backups(ecosystem.as_deref())?;
            Ok(serde_json::to_string_pretty(&rows).unwrap_or_else(|_| "[]".to_string()))
        }
        "mirrors_apply_preset" => {
            let ecosystem = get("ecosystem").ok_or("缺少 ecosystem")?;
            let preset_id = get("preset_id").ok_or("缺少 preset_id")?;
            let scope = get("scope").unwrap_or_else(|| "both".to_string());
            let scope = match scope.to_lowercase().as_str() {
                "env" => mirrors::ApplyScope::Env,
                "file" => mirrors::ApplyScope::File,
                _ => mirrors::ApplyScope::Both,
            };
            let report = mirrors::apply_mirror_preset(&ecosystem, &preset_id, scope)?;
            Ok(serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".to_string()))
        }
        "mirrors_restore_backup" => {
            let backup_id = get("backup_id").ok_or("缺少 backup_id")?;
            mirrors::restore_mirror_backup(&backup_id)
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

fn json_rpc_serialize(v: &serde_json::Value) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| {
        r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"internal serialization"}}"#
            .to_string()
    })
}

/// 处理单条 JSON-RPC 请求，返回 JSON-RPC 响应 body（无 id 的 notification 不返回）
async fn handle_jsonrpc(body: &str, settings: &GeneralSettings) -> Option<String> {
    let req: JsonRpcRequest = match serde_json::from_str(body) {
        Ok(r) => r,
        Err(_) => {
            return Some(json_rpc_serialize(&json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32700, "message": "Parse error" }
            })));
        }
    };
    let id = req.id.clone();
    if id.is_none() && !req.method.starts_with("notifications/") {
        return Some(json_rpc_serialize(&json!({
            "jsonrpc": "2.0",
            "id": null,
            "error": { "code": -32600, "message": "Invalid request: id required" }
        })));
    }

    let result = match req.method.as_str() {
        "initialize" => {
            let res = json!({
                "protocolVersion": "2024-11-05",
                "capabilities": {
                    "tools": {}
                },
                "serverInfo": {
                    "name": "lml-tool",
                    "version": env!("CARGO_PKG_VERSION")
                }
            });
            Some(Ok(json_rpc_serialize(&res)))
        }
        "tools/list" => {
            let tools = tools_to_protocol(settings);
            let res = json!({ "tools": tools });
            Some(Ok(json_rpc_serialize(&res)))
        }
        "tools/call" => {
            let params = match req.params.as_ref().and_then(|p| p.as_object()) {
                Some(o) => o,
                None => {
                    return Some(json_rpc_serialize(&json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32602, "message": "params 必须为对象" }
                    })));
                }
            };
            let name = match params.get("name").and_then(|v| v.as_str()) {
                Some(n) => n.to_string(),
                None => {
                    return Some(json_rpc_serialize(&json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32602, "message": "params.name 必填" }
                    })));
                }
            };
            let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
            match handle_tools_call(&name, &arguments, settings).await {
                Ok(text) => {
                    let content = json!([{ "type": "text", "text": text }]);
                    Some(Ok(json_rpc_serialize(&json!({ "content": content }))))
                }
                Err(e) => Some(Err(e)),
            }
        }
        _ => Some(Err(format!("未知方法: {}", req.method))),
    };

    let response = match result {
        Some(Ok(r)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": serde_json::from_str::<serde_json::Value>(&r).unwrap_or(json!(r))
        }),
        Some(Err(e)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32000, "message": e }
        }),
        None => return None,
    };
    Some(serde_json::to_string(&response).unwrap_or_default())
}

/// MCP HTTP 鉴权 token 提取（优先：Authorization: Bearer / X-MCP-Auth；`?token=` 已弃用但仍兼容）
fn extract_request_token(path: &str, headers: &[httparse::Header<'_>]) -> Option<String> {
    for h in headers {
        if h.name.eq_ignore_ascii_case("authorization") {
            if let Ok(v) = std::str::from_utf8(h.value) {
                let v = v.trim();
                if v.len() > 7 && v[..7].eq_ignore_ascii_case("Bearer ") {
                    let t = v[7..].trim();
                    if !t.is_empty() {
                        return Some(t.to_string());
                    }
                }
            }
        } else if h.name.eq_ignore_ascii_case("x-mcp-auth") {
            if let Ok(v) = std::str::from_utf8(h.value) {
                let t = v.trim();
                if !t.is_empty() {
                    return Some(t.to_string());
                }
            }
        }
    }

    // POST /path?token=xxx — deprecated; prefer Authorization header
    let query = path.split('?').nth(1)?;
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next().unwrap_or("").trim();
        let v = it.next().unwrap_or("").trim();
        if k.eq_ignore_ascii_case("token") && !v.is_empty() {
            eprintln!(
                "[lml-tool mcp] 警告: URL ?token= 鉴权已弃用，请改用 Authorization: Bearer 或 X-MCP-Auth 请求头"
            );
            return Some(v.to_string());
        }
    }
    None
}

/// MCP HTTP 请求体最大字节数（JSON-RPC 单请求，防止恶意大包占内存）
const MAX_MCP_BODY_BYTES: usize = 256 * 1024;
const MAX_MCP_HEADER_BYTES: usize = 16 * 1024;

fn trusted_http_headers(headers: &[httparse::Header<'_>], port: u16) -> bool {
    let allowed_hosts = [
        format!("127.0.0.1:{port}"),
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ];
    let hosts: Vec<_> = headers
        .iter()
        .filter(|h| h.name.eq_ignore_ascii_case("host"))
        .collect();
    if hosts.len() != 1
        || !std::str::from_utf8(hosts[0].value).is_ok_and(|s| {
            allowed_hosts
                .iter()
                .any(|h| h.eq_ignore_ascii_case(s.trim()))
        })
    {
        return false;
    }
    let origins: Vec<_> = headers
        .iter()
        .filter(|h| h.name.eq_ignore_ascii_case("origin"))
        .collect();
    if origins.len() > 1 {
        return false;
    }
    origins.first().is_none_or(|h| {
        std::str::from_utf8(h.value).is_ok_and(|origin| {
            allowed_hosts
                .iter()
                .any(|host| origin.eq_ignore_ascii_case(&format!("http://{host}")))
        })
    })
}

async fn read_http(
    stream: &mut tokio::net::TcpStream,
    buffer: &mut [u8],
) -> std::io::Result<usize> {
    tokio::time::timeout(std::time::Duration::from_secs(15), stream.read(buffer))
        .await
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "MCP read timeout"))?
}

fn parse_content_length(headers: &[httparse::Header<'_>]) -> Option<usize> {
    for h in headers {
        if h.name.eq_ignore_ascii_case("content-length") {
            if let Ok(v) = std::str::from_utf8(h.value) {
                return v.trim().parse().ok();
            }
        }
    }
    None
}

/// 单连接处理：解析 HTTP，校验鉴权（若配置了 token），取 body，按 JSON-RPC 处理，写回 HTTP 响应
async fn serve_connection(mut stream: tokio::net::TcpStream, settings: Arc<GeneralSettings>) {
    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    let mut tmp = [0u8; 4096];

    // 读取并解析到完整 HTTP 头（body 可能已跟在后面，一并处理）
    let (header_len, declared) = loop {
        let n = match read_http(&mut stream, &mut tmp).await {
            Ok(0) => return,
            Ok(n) => n,
            Err(_) => return,
        };
        buf.extend_from_slice(&tmp[..n]);
        let header_end = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|n| n + 4);
        if header_end.unwrap_or(buf.len()) > MAX_MCP_HEADER_BYTES {
            let resp =
                "HTTP/1.1 431 Request Header Fields Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }

        let mut headers = [httparse::EMPTY_HEADER; 32];
        let mut req = Request::new(&mut headers);

        match req.parse(&buf) {
            Ok(Status::Complete(n)) => {
                if !trusted_http_headers(req.headers, settings.mcp_port) {
                    let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    return;
                }
                let method = req.method.unwrap_or("").to_string();
                let path = req.path.unwrap_or("/").to_string();

                if method != "POST" {
                    let resp = "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes()).await;
                    return;
                }

                let declared = parse_content_length(req.headers);
                if declared.is_none()
                    || req
                        .headers
                        .iter()
                        .filter(|h| h.name.eq_ignore_ascii_case("content-length"))
                        .count()
                        != 1
                    || req
                        .headers
                        .iter()
                        .any(|h| h.name.eq_ignore_ascii_case("transfer-encoding"))
                {
                    let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    return;
                }

                // 若配置了 MCP 鉴权 token，要求请求必须携带且一致（这里在读取 body 前完成）
                if let Some(ref expected) = settings.mcp_auth_token {
                    if !expected.is_empty() {
                        let provided_token = extract_request_token(&path, req.headers);
                        if provided_token.as_deref() != Some(expected.as_str()) {
                            // 记录一次鉴权失败，但不泄露完整 token
                            mcp_audit_log(
                                "auth_failed",
                                json!({
                                    "has_token": provided_token.is_some(),
                                    "provided_len": provided_token.as_ref().map(|s| s.len()).unwrap_or(0),
                                }),
                            );
                            let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                            let _ = stream.write_all(resp.as_bytes()).await;
                            return;
                        }
                    }
                }

                break (n, declared);
            }
            Ok(Status::Partial) => continue,
            Err(_) => {
                let resp =
                    "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes()).await;
                return;
            }
        }
    };

    let mut body = if buf.len() > header_len {
        buf[header_len..].to_vec()
    } else {
        vec![]
    };

    if let Some(len) = declared {
        if len > MAX_MCP_BODY_BYTES {
            let resp =
                "HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }

        while body.len() < len {
            let k = match read_http(&mut stream, &mut tmp).await {
                Ok(0) => break,
                Ok(k) => k,
                Err(_) => break,
            };
            body.extend_from_slice(&tmp[..k]);
            if body.len() > MAX_MCP_BODY_BYTES {
                let resp = "HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes()).await;
                return;
            }
        }

        if body.len() < len {
            return;
        }
        body.truncate(len);
    } else if body.len() > MAX_MCP_BODY_BYTES {
        body.truncate(MAX_MCP_BODY_BYTES);
    }

    let body_str = match std::str::from_utf8(&body) {
        Ok(s) => s,
        Err(_) => return,
    };
    let response_body = match handle_jsonrpc(body_str.trim(), &settings).await {
        Some(r) => r,
        None => return,
    };

    let status = "HTTP/1.1 200 OK\r\n";
    let ctype = "Content-Type: application/json; charset=utf-8\r\n";
    let clen = format!("Content-Length: {}\r\n", response_body.len());
    let conn = "Connection: close\r\n\r\n";
    let _ = stream.write_all(status.as_bytes()).await;
    let _ = stream.write_all(ctype.as_bytes()).await;
    let _ = stream.write_all(clen.as_bytes()).await;
    let _ = stream.write_all(conn.as_bytes()).await;
    let _ = stream.write_all(response_body.as_bytes()).await;
}

/// 启动 MCP 服务：绑定端口，循环接受连接；收到 shutdown 信号时退出
pub async fn run_server(
    settings: GeneralSettings,
    mut shutdown: oneshot::Receiver<()>,
) -> std::io::Result<()> {
    let port = settings.mcp_port;
    let addr = format!("127.0.0.1:{}", port);
    let listener = TcpListener::bind(&addr).await?;
    let settings = Arc::new(settings);
    let permits = Arc::new(tokio::sync::Semaphore::new(64));
    let mut connections = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut shutdown => break,
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            accept_result = listener.accept() => {
                let (stream, _) = match accept_result {
                    Ok(x) => x,
                    Err(_) => continue,
                };
                let set = Arc::clone(&settings);
                let Ok(permit) = permits.clone().try_acquire_owned() else { continue; };
                connections.spawn(async move {
                    let _permit = permit;
                    let _ = tokio::time::timeout(std::time::Duration::from_secs(180), serve_connection(stream, set)).await;
                });
            }
        }
    }
    connections.abort_all();
    while connections.join_next().await.is_some() {}
    Ok(())
}

#[cfg(test)]
mod auth_tests {
    use super::extract_request_token;

    #[test]
    fn extract_bearer_token() {
        let headers = [httparse::Header {
            name: "Authorization",
            value: b"Bearer secret-token",
        }];
        assert_eq!(
            extract_request_token("/mcp", &headers).as_deref(),
            Some("secret-token")
        );
    }

    #[test]
    fn extract_x_mcp_auth_header() {
        let headers = [httparse::Header {
            name: "X-MCP-Auth",
            value: b"header-token",
        }];
        assert_eq!(
            extract_request_token("/mcp", &headers).as_deref(),
            Some("header-token")
        );
    }

    #[test]
    fn extract_query_token() {
        assert_eq!(
            extract_request_token("/mcp?token=query-token", &[]).as_deref(),
            Some("query-token")
        );
    }

    #[test]
    fn extract_missing_token() {
        let headers = [httparse::Header {
            name: "Authorization",
            value: b"Basic abc",
        }];
        assert_eq!(extract_request_token("/mcp", &headers), None);
    }
}

#[cfg(test)]
mod http_boundary_tests {
    use super::*;

    async fn request(origin: Option<&str>, host: Option<&str>, token: &str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let settings = Arc::new(GeneralSettings {
            mcp_port: port,
            mcp_auth_token: Some("test-token".into()),
            ..GeneralSettings::default()
        });
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            serve_connection(stream, settings).await;
        });
        let mut client = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        let host = host
            .map(str::to_owned)
            .unwrap_or_else(|| format!("127.0.0.1:{port}"));
        let origin = origin
            .map(|s| format!("Origin: {s}\r\n"))
            .unwrap_or_default();
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#;
        client.write_all(format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\n{origin}Authorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes()).await.unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).await.unwrap();
        server.await.unwrap();
        response
    }

    #[tokio::test]
    async fn rejects_browser_origin_and_rebinding_but_accepts_local_client() {
        assert!(request(Some("https://evil.example"), None, "test-token")
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(request(Some("null"), None, "test-token")
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(request(None, Some("rebind.example:12806"), "test-token")
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(request(None, None, "wrong")
            .await
            .starts_with("HTTP/1.1 401"));
        assert!(request(None, None, "test-token")
            .await
            .starts_with("HTTP/1.1 200"));
    }

    #[test]
    fn only_exact_origin_and_single_host_are_trusted() {
        let headers = [
            httparse::Header {
                name: "Host",
                value: b"localhost:12806",
            },
            httparse::Header {
                name: "Origin",
                value: b"http://localhost:12806",
            },
        ];
        assert!(trusted_http_headers(&headers, 12806));
        assert!(!trusted_http_headers(&headers, 12807));
        assert!(!trusted_http_headers(&[headers[0], headers[0]], 12806));
    }
}
