use super::{catalog, tools::handle_tools_call};
use crate::GeneralSettings;
use serde::Deserialize;
use serde_json::json;

/// JSON-RPC 请求
#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    #[allow(dead_code)]
    jsonrpc: Option<String>,
    id: Option<serde_json::Value>,
    method: String,
    params: Option<serde_json::Value>,
}

/// Catalog metadata filtered by the current exposure settings.
fn tools_to_protocol(settings: &GeneralSettings) -> Vec<serde_json::Value> {
    let enabled: std::collections::HashSet<String> = crate::effective_mcp_tool_ids(settings)
        .into_iter()
        .collect();
    catalog::tool_specs()
        .iter()
        .filter(|spec| enabled.contains(spec.id))
        .map(|spec| {
            json!({
                "name": spec.id,
                "description": spec.description,
                "inputSchema": catalog::input_schema_for(spec.id),
            })
        })
        .collect()
}

fn json_rpc_serialize(v: &serde_json::Value) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| {
        r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"internal serialization"}}"#
            .to_string()
    })
}

/// 处理单条 JSON-RPC 请求，返回 JSON-RPC 响应 body。
pub(super) async fn handle_jsonrpc(body: &str, settings: &GeneralSettings) -> Option<String> {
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
            Ok(res)
        }
        "tools/list" => {
            let tools = tools_to_protocol(settings);
            let res = json!({ "tools": tools });
            Ok(res)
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
                    Ok(json!({ "content": content }))
                }
                Err(e) => Err(e),
            }
        }
        _ => Err(format!("未知方法: {}", req.method)),
    };

    let response = match result {
        Ok(result) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": result
        }),
        Err(e) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32000, "message": e }
        }),
    };
    Some(serde_json::to_string(&response).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn preserves_structured_results_ids_and_tool_exposure() {
        let settings = GeneralSettings {
            mcp_tool_ids: Some(vec!["ec2_list_tenants".into()]),
            ..GeneralSettings::default()
        };
        for method in ["initialize", "tools/list"] {
            let request = json!({ "jsonrpc": "2.0", "id": "request-1", "method": method });
            let response = handle_jsonrpc(&request.to_string(), &settings)
                .await
                .unwrap();
            let response: serde_json::Value = serde_json::from_str(&response).unwrap();
            assert_eq!(response["id"], "request-1");
            assert!(response["result"].is_object());
            if method == "tools/list" {
                let tools = response["result"]["tools"].as_array().unwrap();
                assert_eq!(tools.len(), 1);
                assert_eq!(tools[0]["name"], "ec2_list_tenants");
                assert!(tools[0]["inputSchema"].is_object());
            }
        }
        for (request, code) in [
            ("invalid json", -32700),
            (r#"{"method":"initialize"}"#, -32600),
            (r#"{"id":1,"method":"tools/call"}"#, -32602),
            (
                r#"{"id":1,"method":"tools/call","params":{"name":"proxy_disable"}}"#,
                -32000,
            ),
        ] {
            let response = handle_jsonrpc(request, &settings).await.unwrap();
            let response: serde_json::Value = serde_json::from_str(&response).unwrap();
            assert_eq!(response["error"]["code"], code);
        }
    }
}
