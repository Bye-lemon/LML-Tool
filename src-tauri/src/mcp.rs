//! MCP (Model Context Protocol) 服务：在指定端口提供 HTTP JSON-RPC，对外暴露 EC2、网卡、代理等工具。

/// 按类别划分的工具 ID，供设置页子 tab 与默认推导使用
pub const EC2_TOOL_IDS: &[&str] = &[
    "ec2_list_tenants",
    "ec2_list_instances",
    "ec2_start_instance",
    "ec2_stop_instance",
    "ec2_reboot_instance",
];
pub const NETWORK_TOOL_IDS: &[&str] = &[
    "network_list_interfaces",
    "network_list_profiles",
    "network_apply_profile",
];
pub const PROXY_TOOL_IDS: &[&str] = &[
    "proxy_list_profiles",
    "proxy_apply",
    "proxy_disable",
    "proxy_get_state",
];
pub const ALL_MCP_TOOL_IDS: &[&str] = &[
    "ec2_list_tenants",
    "ec2_list_instances",
    "ec2_start_instance",
    "ec2_stop_instance",
    "ec2_reboot_instance",
    "network_list_interfaces",
    "network_list_profiles",
    "network_apply_profile",
    "proxy_list_profiles",
    "proxy_apply",
    "proxy_disable",
    "proxy_get_state",
];

use crate::{
    list_ec2_instances_impl, reboot_ec2_instance_impl, start_ec2_instance_impl, stop_ec2_instance_impl,
    ec2_config_path, network_config_path, proxy_config_path, GeneralSettings, InstanceRow,
    TenantDto, mcp_audit_log,
};
use crate::config;
use crate::network;
use crate::proxy;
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
    vec![
        McpTool {
            name: "ec2_list_tenants".to_string(),
            description: "列出 EC2 配置中的租户（tenant）列表，用于后续指定 tenant_id 查询实例".to_string(),
            input_schema: json!({"type": "object", "properties": {}, "required": []}),
        },
        McpTool {
            name: "ec2_list_instances".to_string(),
            description: "列出指定租户下的 EC2 实例（状态、类型、IP 等）".to_string(),
            input_schema: json!({"type": "object", "properties": {"tenant_id": {"type": "string", "description": "租户 ID"}}, "required": ["tenant_id"]}),
        },
        McpTool {
            name: "ec2_start_instance".to_string(),
            description: "启动指定 EC2 实例".to_string(),
            input_schema: json!({"type": "object", "properties": {"tenant_id": {"type": "string"}, "instance_id": {"type": "string"}}, "required": ["tenant_id", "instance_id"]}),
        },
        McpTool {
            name: "ec2_stop_instance".to_string(),
            description: "停止指定 EC2 实例，可选强制关机".to_string(),
            input_schema: json!({"type": "object", "properties": {"tenant_id": {"type": "string"}, "instance_id": {"type": "string"}, "force": {"type": "boolean", "default": false}}, "required": ["tenant_id", "instance_id"]}),
        },
        McpTool {
            name: "ec2_reboot_instance".to_string(),
            description: "重启指定 EC2 实例".to_string(),
            input_schema: json!({"type": "object", "properties": {"tenant_id": {"type": "string"}, "instance_id": {"type": "string"}}, "required": ["tenant_id", "instance_id"]}),
        },
        McpTool {
            name: "network_list_interfaces".to_string(),
            description: "列出本机网卡接口名称列表".to_string(),
            input_schema: json!({"type": "object", "properties": {}, "required": []}),
        },
        McpTool {
            name: "network_list_profiles".to_string(),
            description: "列出网络配置中的 profile 列表（来自 network.toml）".to_string(),
            input_schema: json!({"type": "object", "properties": {}, "required": []}),
        },
        McpTool {
            name: "network_apply_profile".to_string(),
            description: "应用指定网络 profile 到指定网卡（需管理员权限时可能失败）".to_string(),
            input_schema: json!({"type": "object", "properties": {"profile_id": {"type": "string"}, "interface": {"type": "string", "description": "网卡名称"}}, "required": ["profile_id", "interface"]}),
        },
        McpTool {
            name: "proxy_list_profiles".to_string(),
            description: "列出代理配置中的 profile 列表（来自 proxy.toml）".to_string(),
            input_schema: json!({"type": "object", "properties": {}, "required": []}),
        },
        McpTool {
            name: "proxy_apply".to_string(),
            description: "应用指定代理 profile（仅 Windows 系统代理）".to_string(),
            input_schema: json!({"type": "object", "properties": {"profile_id": {"type": "string"}}, "required": ["profile_id"]}),
        },
        McpTool {
            name: "proxy_disable".to_string(),
            description: "关闭系统代理".to_string(),
            input_schema: json!({"type": "object", "properties": {}, "required": []}),
        },
        McpTool {
            name: "proxy_get_state".to_string(),
            description: "获取当前系统代理状态".to_string(),
            input_schema: json!({"type": "object", "properties": {}, "required": []}),
        },
    ]
}

/// 构建当前设置下对外暴露的 MCP 工具列表（按 mcp_tool_ids 或旧版三开关过滤）
fn build_tools_list(settings: &GeneralSettings) -> Vec<McpTool> {
    let enabled: std::collections::HashSet<String> =
        crate::effective_mcp_tool_ids(settings).into_iter().collect();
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
    let enabled: std::collections::HashSet<String> =
        crate::effective_mcp_tool_ids(settings).into_iter().collect();
    if !enabled.contains(name) {
        return Err(format!("工具未暴露: {}", name));
    }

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
            let list: Vec<serde_json::Value> = cfg
                .profiles
                .iter()
                .map(|p| {
                    json!({
                        "profile_id": p.profile_id,
                        "name": p.name,
                        "server": p.server
                    })
                })
                .collect();
            Ok(serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".to_string()))
        }
        "proxy_apply" => {
            let profile_id = get("profile_id").ok_or("缺少 profile_id")?;
            let path = proxy_config_path();
            proxy::apply_proxy_profile(&path, &profile_id).map_err(|e| e.to_string())
        }
        "proxy_disable" => {
            proxy::disable_proxy().map_err(|e| e.to_string())
        }
        "proxy_get_state" => {
            let state = proxy::get_current_proxy_state().map_err(|e| e.to_string())?;
            Ok(serde_json::to_string_pretty(&state).unwrap_or_else(|_| "{}".to_string()))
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

/// 处理单条 JSON-RPC 请求，返回 JSON-RPC 响应 body（无 id 的 notification 不返回）
async fn handle_jsonrpc(body: &str, settings: &GeneralSettings) -> Option<String> {
    let req: JsonRpcRequest = match serde_json::from_str(body) {
        Ok(r) => r,
        Err(_) => {
            return Some(
                serde_json::to_string(&json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": "Parse error" }
                }))
                .unwrap(),
            );
        }
    };
    let id = req.id.clone();
    if id.is_none() && !req.method.starts_with("notifications/") {
        return Some(
            serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32600, "message": "Invalid request: id required" }
            }))
            .unwrap(),
        );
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
                    "version": "0.1.0"
                }
            });
            Some(Ok(serde_json::to_string(&res).unwrap()))
        }
        "tools/list" => {
            let tools = tools_to_protocol(settings);
            let res = json!({ "tools": tools });
            Some(Ok(serde_json::to_string(&res).unwrap()))
        }
        "tools/call" => {
            let params = match req.params.as_ref().and_then(|p| p.as_object()) {
                Some(o) => o,
                None => {
                    return Some(
                        serde_json::to_string(&json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": "params 必须为对象" }
                        }))
                        .unwrap(),
                    );
                }
            };
            let name = match params.get("name").and_then(|v| v.as_str()) {
                Some(n) => n.to_string(),
                None => {
                    return Some(
                        serde_json::to_string(&json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": "params.name 必填" }
                        }))
                        .unwrap(),
                    );
                }
            };
            let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
            match handle_tools_call(&name, &arguments, settings).await {
                Ok(text) => {
                    let content = json!([{ "type": "text", "text": text }]);
                    Some(Ok(serde_json::to_string(&json!({ "content": content })).unwrap()))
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

/// 从 HTTP 请求头与请求行中提取客户端提供的鉴权 token（Bearer / X-MCP-Auth / query token=）
fn extract_request_token(request_line: &str, headers_block: &str) -> Option<String> {
    for line in headers_block.lines().skip(1) {
        let line = line.trim();
        if line.len() > 14 && line[..14].eq_ignore_ascii_case("Authorization:") {
            let v = line[14..].trim();
            if v.len() > 7 && v[..7].eq_ignore_ascii_case("Bearer ") {
                let t = v[7..].trim();
                if !t.is_empty() {
                    return Some(t.to_string());
                }
            }
        }
        if line.len() > 11 && line[..11].eq_ignore_ascii_case("X-MCP-Auth:") {
            let t = line[11..].trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    // POST /path?token=xxx HTTP/1.1
    let path_query = request_line.split_whitespace().nth(1)?;
    let query = path_query.split('?').nth(1)?;
    for pair in query.split('&') {
        let (k, v) = match pair.find('=') {
            Some(i) => (pair[..i].trim(), pair[i + 1..].trim()),
            None => continue,
        };
        if k.eq_ignore_ascii_case("token") && !v.is_empty() {
            return Some(v.to_string());
        }
    }
    None
}

/// 单连接处理：解析 HTTP，校验鉴权（若配置了 token），取 body，按 JSON-RPC 处理，写回 HTTP 响应
async fn serve_connection(
    mut stream: tokio::net::TcpStream,
    settings: Arc<GeneralSettings>,
) {
    let mut buf = [0u8; 8192];
    let n = match stream.read(&mut buf).await {
        Ok(0) => return,
        Ok(n) => n,
        Err(_) => return,
    };
    let head = match std::str::from_utf8(&buf[..n]) {
        Ok(h) => h,
        Err(_) => return,
    };
    let (headers, rest) = match head.find("\r\n\r\n") {
        Some(i) => (&head[..i], &head[i + 4..]),
        None => return,
    };
    let request_line = headers.lines().next().unwrap_or("");
    if !request_line.starts_with("POST ") {
        let resp = "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes()).await;
        return;
    }
    // 若配置了 MCP 鉴权 token，要求请求必须携带且一致
    if let Some(ref expected) = settings.mcp_auth_token {
        if !expected.is_empty() {
            let provided = extract_request_token(request_line, headers);
            if provided.as_deref() != Some(expected.as_str()) {
                // 记录一次鉴权失败，但不泄露完整 token
                mcp_audit_log(
                    "auth_failed",
                    json!({
                        "has_token": provided.is_some(),
                        "provided_len": provided.as_ref().map(|s| s.len()).unwrap_or(0),
                    }),
                );
                let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes()).await;
                return;
            }
        }
    }
    let mut body = rest.as_bytes().to_vec();
    if body.len() < head.len() - (headers.len() + 4) {
        let mut extra = vec![0u8; 4096];
        while let Ok(k) = stream.read(&mut extra).await {
            if k == 0 {
                break;
            }
            body.extend_from_slice(&extra[..k]);
        }
    }
    let body_str = match String::from_utf8(body) {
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
    loop {
        tokio::select! {
            _ = &mut shutdown => break,
            accept_result = listener.accept() => {
                let (stream, _) = match accept_result {
                    Ok(x) => x,
                    Err(_) => continue,
                };
                let set = Arc::clone(&settings);
                tokio::spawn(async move {
                    serve_connection(stream, set).await;
                });
            }
        }
    }
    Ok(())
}
