use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, time::Duration};

#[derive(Serialize, Deserialize)]
pub struct ChatTemplateMetadata {
    model: String,
    revision: String,
    templates: BTreeMap<String, String>,
    special_tokens: BTreeMap<String, String>,
}

type ExtractedTemplateConfig = (BTreeMap<String, String>, BTreeMap<String, String>);

fn extract(config: &Value, jinja: Option<String>) -> Result<ExtractedTemplateConfig, String> {
    let mut templates = BTreeMap::new();
    match &config["chat_template"] {
        Value::String(value) => {
            templates.insert("default".into(), value.clone());
        }
        Value::Array(values) => {
            for value in values {
                if let (Some(name), Some(template)) =
                    (value["name"].as_str(), value["template"].as_str())
                {
                    templates.insert(name.into(), template.into());
                }
            }
        }
        Value::Object(values) => {
            for (name, value) in values {
                if let Some(template) = value.as_str() {
                    templates.insert(name.clone(), template.into());
                }
            }
        }
        _ => {}
    }
    if let Some(jinja) = jinja {
        templates.insert("default".into(), jinja);
    }
    templates.retain(|_, value| !value.trim().is_empty());
    if templates.is_empty() {
        return Err("此模型没有 Chat Template，不能推测其对话格式。".into());
    }
    let mut tokens = BTreeMap::new();
    if let Some(config) = config.as_object() {
        for (key, value) in config {
            if key.ends_with("_token") {
                if let Some(content) = value.as_str().or_else(|| value["content"].as_str()) {
                    tokens.insert(key.clone(), content.into());
                }
            }
        }
    }
    Ok((templates, tokens))
}

async fn fetch(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > 4 * 1024 * 1024 {
            return Err("模板配置超过 4 MiB 限制".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn nlp_chat_template(
    model: String,
    source: String,
) -> Result<ChatTemplateMetadata, String> {
    let origin = match source.as_str() {
        "huggingface" => "https://huggingface.co",
        "hf-mirror" => "https://hf-mirror.com",
        _ => return Err("未知下载源".into()),
    };
    let _guard = super::nlp::DOWNLOAD.lock().await;
    // Accept only a model already validated and stored by the Tokenizer loader.
    let info = super::nlp::nlp_list_tokenizers()?
        .into_iter()
        .find(|info| {
            serde_json::to_value(info)
                .ok()
                .is_some_and(|v| v["model"].as_str() == Some(&model))
        })
        .ok_or("请先在分词实验室缓存此模型")?;
    let value = serde_json::to_value(info).map_err(|e| e.to_string())?;
    let revision = value["repository"]["revision"]
        .as_str()
        .ok_or("旧缓存没有固定仓库版本，请重新下载 Tokenizer 后读取模板")?;
    if revision.len() != 40 || !revision.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("无效的缓存版本".into());
    }
    let dir =
        super::nlp_cache::cache_root()?.join(format!("{:x}", Sha256::digest(model.as_bytes())));
    let path = dir.join("chat-metadata.json");
    if let Ok(bytes) = std::fs::metadata(&path).and_then(|metadata| {
        if metadata.len() > 4 * 1024 * 1024 {
            return Err(std::io::Error::other("模板缓存超过 4 MiB"));
        }
        std::fs::read(&path)
    }) {
        if let Ok(saved) = serde_json::from_slice::<ChatTemplateMetadata>(&bytes) {
            if saved.revision == revision && saved.model == model {
                return Ok(saved);
            }
        }
    }
    let client = super::network_proxy::builder_for(&super::network_proxy::get_network_proxy()?)?
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let listed = |name: &str| {
        value["repository"]["files"]
            .as_array()
            .is_some_and(|files| files.iter().any(|f| f.as_str() == Some(name)))
    };
    let mut config: Value = if listed("tokenizer_config.json") {
        serde_json::from_slice(
            &fetch(
                &client,
                &format!("{origin}/{model}/resolve/{revision}/tokenizer_config.json"),
            )
            .await?,
        )
        .map_err(|e| e.to_string())?
    } else {
        serde_json::json!({})
    };
    if listed("special_tokens_map.json") {
        let special: Value = serde_json::from_slice(
            &fetch(
                &client,
                &format!("{origin}/{model}/resolve/{revision}/special_tokens_map.json"),
            )
            .await?,
        )
        .map_err(|e| e.to_string())?;
        if let (Some(config), Some(special)) = (config.as_object_mut(), special.as_object()) {
            for (key, value) in special {
                config.insert(key.clone(), value.clone());
            }
        }
    }
    let jinja = if listed("chat_template.jinja") {
        Some(
            String::from_utf8(
                fetch(
                    &client,
                    &format!("{origin}/{model}/resolve/{revision}/chat_template.jinja"),
                )
                .await?,
            )
            .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };
    let (templates, special_tokens) = extract(&config, jinja)?;
    let result = ChatTemplateMetadata {
        model,
        revision: revision.into(),
        templates,
        special_tokens,
    };
    let bytes = serde_json::to_vec(&result).map_err(|e| e.to_string())?;
    if bytes.len() > 4 * 1024 * 1024 {
        return Err("模板缓存超过 4 MiB 限制".into());
    }
    let temporary = dir.join("chat-metadata.part");
    std::fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&temporary, path).map_err(|e| e.to_string())?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extracts_named_templates_and_added_token_content() {
        let config = serde_json::json!({"chat_template":[{"name":"tool_use","template":"tools"},{"name":"default","template":"chat"}],"bos_token":{"content":"<s>"}});
        let (templates, tokens) = extract(&config, Some("file wins".into())).unwrap();
        assert_eq!(templates["default"], "file wins");
        assert_eq!(templates["tool_use"], "tools");
        assert_eq!(tokens["bos_token"], "<s>");
        assert!(extract(&Value::Null, None).is_err());
    }
}
