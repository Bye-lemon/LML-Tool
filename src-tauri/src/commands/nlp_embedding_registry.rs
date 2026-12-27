use super::nlp_embedding::{regular, FILES};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri_plugin_dialog::DialogExt;

pub(super) const LOCAL_MAX_BYTES: u64 = 512 * 1024 * 1024;
fn encoding_protocol() -> serde_json::Value {
    serde_json::json!({"version":1,"transformers":"4.3.0","onnxruntime":"1.31.0-dev.20260914-8d85527a0","dtype":"q8","normalized":true,"batchSize":1,"truncationSide":"right","device":"wasm","numThreads":1})
}
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpec {
    pub id: String,
    pub revision: String,
    pub label: String,
    pub dimensions: usize,
    pub max_tokens: usize,
    pub pooling: String,
    pub query_prefix: String,
    pub passage_prefix: String,
    pub special_tokens: [u32; 2],
    pub fingerprint: String,
    pub local: bool,
    pub prefix: bool,
    pub protocol: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hub: Option<HubOrigin>,
}
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HubOrigin {
    pub repository: String,
    pub revision: String,
    pub weight_file: String,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ImportManifest {
    pub schema_version: u32,
    pub label: String,
    pub dimensions: usize,
    pub max_tokens: usize,
    pub pooling: String,
    #[serde(default)]
    pub query_prefix: String,
    #[serde(default)]
    pub passage_prefix: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hub: Option<HubOrigin>,
}
pub(super) fn registry_directory() -> Result<PathBuf, String> {
    let root = super::nlp_cache::cache_root()?;
    let embeddings = root.join("embeddings");
    let registry = embeddings.join("registry");
    for path in [&root, &embeddings, &registry] {
        regular(path)?;
    }
    Ok(registry)
}
pub(super) fn model_spec(model: &str) -> Result<ModelSpec, String> {
    let builtin = match model {
        "Xenova/multilingual-e5-small" => Some((
            "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
            "Multilingual E5 Small · 中英文",
            512,
            "query: ",
            "passage: ",
            [0, 2],
            "query-passage",
        )),
        "Xenova/all-MiniLM-L6-v2" => Some((
            "751bff37182d3f1213fa05d7196b954e230abad9",
            "MiniLM L6 v2 · 英语对照",
            256,
            "",
            "",
            [101, 102],
            "none",
        )),
        _ => None,
    };
    if let Some((revision, label, max_tokens, query, passage, special_tokens, protocol)) = builtin {
        return Ok(ModelSpec {
            id: model.into(),
            revision: revision.into(),
            label: label.into(),
            dimensions: 384,
            max_tokens,
            pooling: "mean".into(),
            query_prefix: query.into(),
            passage_prefix: passage.into(),
            special_tokens,
            fingerprint: format!("{revision}:q8:mean:{protocol}:v1:transformers-4.3.0:ort-1.31.0-dev.20260914-8d85527a0"),
            local: false,
            prefix: !query.is_empty(),
            protocol: encoding_protocol(),
            hub: None,
        });
    }
    let id = model
        .strip_prefix("local/")
        .filter(|id| id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("未支持的 embedding 模型")?;
    let path = registry_directory()?.join(format!("{id}.json"));
    regular(&path)?;
    if fs::metadata(&path).map_err(|_| "本地模型登记不存在")?.len() > 32768 {
        return Err("本地模型登记超过容量限制".into());
    }
    let spec: ModelSpec = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|_| "本地模型登记损坏")?;
    if spec.id != model || spec.revision != id || spec.fingerprint != id || !spec.local {
        return Err("本地模型登记身份不一致".into());
    }
    validate_spec(&spec)?;
    Ok(spec)
}
fn validate_spec(spec: &ModelSpec) -> Result<(), String> {
    if let Some(hub) = &spec.hub {
        if super::nlp::model_id(&hub.repository)? != hub.repository
            || hub.revision.len() != 40
            || !hub.revision.bytes().all(|b| b.is_ascii_hexdigit())
            || !super::nlp_embedding_hub::native::safe_file(&hub.weight_file)
        {
            return Err("HF 模型来源登记无效".into());
        }
    }
    let native = super::nlp_embedding_hub::native::is_native(spec);
    if native {
        super::nlp_embedding_hub::native::validate_protocol(spec)?;
    }
    if !native && spec.protocol != encoding_protocol() {
        return Err("模型运行时协议已变化，请重新导入模型并重建向量库".into());
    }
    if spec.label.trim().is_empty()
        || spec.label.len() > 240
        || !(2..=4096).contains(&spec.dimensions)
        || !(8..=8192).contains(&spec.max_tokens)
        || !(if native {
            &["mean", "cls", "last"][..]
        } else {
            &["mean", "cls"][..]
        })
        .contains(&spec.pooling.as_str())
        || spec.query_prefix.len() > 512
        || spec.passage_prefix.len() > 512
    {
        return Err("模型名称、维度、长度、Pooling 或前缀配置无效".into());
    }
    Ok(())
}
pub(super) fn model_ids() -> Result<Vec<String>, String> {
    let mut ids = vec![
        "Xenova/multilingual-e5-small".into(),
        "Xenova/all-MiniLM-L6-v2".into(),
    ];
    let dir = registry_directory()?;
    if dir.exists() {
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            if path.extension().and_then(|v| v.to_str()) == Some("json") {
                if let Some(name) = path
                    .file_stem()
                    .and_then(|v| v.to_str())
                    .filter(|id| id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit()))
                {
                    ids.push(format!("local/{name}"));
                }
            }
        }
    }
    ids.sort();
    Ok(ids)
}
fn read_package_file(root: &Path, name: &str, limit: u64) -> Result<Vec<u8>, String> {
    let path = root.join(name);
    regular(&path)?;
    let meta = fs::metadata(&path).map_err(|e| format!("{name}：{e}"))?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > limit {
        return Err(format!("{name} 为空、不是文件或超过容量限制"));
    }
    fs::read(path).map_err(|e| e.to_string())
}
pub(super) type PackageFiles = Vec<(String, Vec<u8>)>;

fn validate_package(root: &Path) -> Result<(ModelSpec, PackageFiles), String> {
    validate_package_checked(root, &|| Ok(()))
}

fn validate_package_checked(
    root: &Path,
    checkpoint: &impl Fn() -> Result<(), String>,
) -> Result<(ModelSpec, PackageFiles), String> {
    checkpoint()?;
    regular(root)?;
    regular(&root.join("onnx"))?;
    let manifest: ImportManifest =
        serde_json::from_slice(&read_package_file(root, "embedding-model.json", 32768)?)
            .map_err(|e| format!("embedding-model.json 无效：{e}"))?;
    let mut files = Vec::new();
    for name in FILES {
        checkpoint()?;
        let bytes = read_package_file(
            root,
            name,
            if name.ends_with(".onnx") {
                LOCAL_MAX_BYTES
            } else {
                24 * 1024 * 1024
            },
        )?;
        files.push((name.to_string(), bytes));
    }
    validate_package_files(manifest, files)
}

pub(super) fn validate_package_files(
    manifest: ImportManifest,
    files: PackageFiles,
) -> Result<(ModelSpec, PackageFiles), String> {
    if manifest.schema_version != 1 {
        return Err("模型包 schemaVersion 必须为 1".into());
    }
    if files.len() != FILES.len()
        || files.iter().zip(FILES).any(|((name, bytes), expected)| {
            name != expected
                || bytes.is_empty()
                || bytes.len() as u64
                    > if name.ends_with(".onnx") {
                        LOCAL_MAX_BYTES
                    } else {
                        24 * 1024 * 1024
                    }
        })
    {
        return Err("模型包文件缺失、顺序错误或超过容量限制".into());
    }
    let mut fingerprint = Sha256::new();
    fingerprint
        .update(b"lml-embedding-v1:q8:unit-batch:normalized:right-truncation-preserve-boundaries");
    fingerprint.update(serde_json::to_vec(&encoding_protocol()).map_err(|e| e.to_string())?);
    fingerprint.update(serde_json::to_vec(&manifest).map_err(|e| e.to_string())?);
    for (name, bytes) in &files {
        fingerprint.update(name.as_bytes());
        fingerprint.update(Sha256::digest(bytes));
    }
    let config: serde_json::Value =
        serde_json::from_slice(&files[0].1).map_err(|_| "config.json 不是有效 JSON")?;
    let tokenizer_config: serde_json::Value =
        serde_json::from_slice(&files[2].1).map_err(|_| "tokenizer_config.json 不是有效 JSON")?;
    let tokenizer_json: serde_json::Value =
        serde_json::from_slice(&files[1].1).map_err(|_| "tokenizer.json 不是有效 JSON")?;
    if tokenizer_json
        .get("truncation")
        .is_some_and(|value| !value.is_null())
        || tokenizer_json
            .get("padding")
            .is_some_and(|value| !value.is_null())
    {
        return Err("tokenizer.json 不得预设截断或填充；模型实验由运行时统一控制这些设置".into());
    }
    let length_valid = tokenizer_config
        .get("model_max_length")
        .filter(|value| !value.is_null())
        .is_none_or(|value| {
            value
                .as_f64()
                .is_some_and(|limit| limit.is_finite() && limit >= manifest.max_tokens as f64)
        });
    let side_valid = tokenizer_config
        .get("truncation_side")
        .filter(|value| !value.is_null())
        .is_none_or(|value| value.as_str() == Some("right"));
    if !length_valid || !side_valid {
        return Err("tokenizer_config.json 的长度预算或截断方向与模型包约定不一致".into());
    }
    if !matches!(config["model_type"].as_str(), Some("bert" | "xlm-roberta"))
        || config.get("auto_map").is_some()
        || tokenizer_config.get("auto_map").is_some()
    {
        return Err("本地包仅支持 BERT / XLM-R 的内置实现，不支持自定义代码或 auto_map".into());
    }
    if config["hidden_size"].as_u64() != Some(manifest.dimensions as u64)
        || config["max_position_embeddings"].as_u64().unwrap_or(0) < manifest.max_tokens as u64
    {
        return Err(
            "config.json 的 hidden_size / max_position_embeddings 与模型包元数据不一致".into(),
        );
    }
    let tokenizer = tokenizers::Tokenizer::from_bytes(&files[1].1)
        .map_err(|e| format!("分词器无法载入：{e}"))?;
    let boundary = tokenizer.encode("", true).map_err(|e| e.to_string())?;
    if boundary.get_ids().len() != 2 {
        return Err("只支持带一个起始和一个结束 Token 的单序列模板".into());
    }
    let special_tokens = [boundary.get_ids()[0], boundary.get_ids()[1]];
    for input in [
        &manifest.query_prefix,
        &manifest.passage_prefix,
        "local embedding validation",
    ] {
        let encoded = tokenizer.encode(input, true).map_err(|e| e.to_string())?;
        if encoded.get_ids().first() != Some(&special_tokens[0])
            || encoded.get_ids().last() != Some(&special_tokens[1])
        {
            return Err("分词器特殊 Token 模板不一致".into());
        }
    }
    for prefix in [&manifest.query_prefix, &manifest.passage_prefix] {
        if tokenizer
            .encode(prefix.as_str(), true)
            .map_err(|e| e.to_string())?
            .len()
            >= manifest.max_tokens
        {
            return Err("任务前缀和特殊 Token 已占满 Token 上限，请缩短前缀或提高上限".into());
        }
    }
    let hash = format!("{:x}", crate::hash::hexd(fingerprint.finalize()));
    let spec = ModelSpec {
        id: format!("local/{hash}"),
        revision: hash.clone(),
        label: manifest.label,
        dimensions: manifest.dimensions,
        max_tokens: manifest.max_tokens,
        pooling: manifest.pooling,
        prefix: !manifest.query_prefix.is_empty(),
        query_prefix: manifest.query_prefix,
        passage_prefix: manifest.passage_prefix,
        special_tokens,
        fingerprint: hash,
        local: true,
        protocol: encoding_protocol(),
        hub: manifest.hub,
    };
    validate_spec(&spec)?;
    Ok((spec, files))
}
pub(super) fn import_package(
    cache: &super::nlp_embedding_cache::EmbeddingVerifiedCache,
    root: &Path,
) -> Result<super::nlp_embedding_cache::ModelCache, String> {
    let (spec, files) = validate_package(root)?;
    register_package(cache, spec, files, || Ok(()))
}

pub(super) fn register_package(
    cache: &super::nlp_embedding_cache::EmbeddingVerifiedCache,
    spec: ModelSpec,
    files: PackageFiles,
    checkpoint: impl Fn() -> Result<(), String>,
) -> Result<super::nlp_embedding_cache::ModelCache, String> {
    checkpoint()?;
    let registry = registry_directory()?;
    fs::create_dir_all(&registry).map_err(|e| e.to_string())?;
    let directory = super::nlp_embedding_cache::directory_for(&spec)?;
    fs::create_dir_all(directory.join("onnx")).map_err(|e| e.to_string())?;
    // Content-derived identity makes repeat import idempotent and never overwrites another version.
    for (name, bytes) in files {
        checkpoint()?;
        let path = directory.join(&name);
        let checksum = if super::nlp_embedding_hub::native::is_native(&spec) {
            path.with_file_name(format!(
                "{}.sha256",
                path.file_name().unwrap_or_default().to_string_lossy()
            ))
        } else {
            path.with_extension("sha256")
        };
        regular(&path)?;
        regular(&checksum)?;
        fs::write(&path, &bytes).map_err(|e| e.to_string())?;
        fs::write(
            checksum,
            format!("{:x}", crate::hash::hexd(Sha256::digest(&bytes))),
        )
        .map_err(|e| e.to_string())?;
    }
    let registration = registry.join(format!("{}.json", spec.revision));
    checkpoint()?;
    regular(&registration)?;
    fs::write(
        registration,
        serde_json::to_vec_pretty(&spec).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    super::nlp_embedding_cache::inspect(cache, &spec.id, true)
}
#[tauri::command]
pub async fn nlp_embedding_import(
    app: tauri::AppHandle,
    cache: tauri::State<'_, super::nlp_embedding_cache::EmbeddingVerifiedCache>,
) -> Result<Option<super::nlp_embedding_cache::ModelCache>, crate::error::AppError> {
    nlp_embedding_import_cmd_inner(app, cache.inner().clone())
        .await
        .map_err(crate::error::AppError::InvalidInput)
}
async fn nlp_embedding_import_cmd_inner(
    app: tauri::AppHandle,
    cache: super::nlp_embedding_cache::EmbeddingVerifiedCache,
) -> Result<Option<super::nlp_embedding_cache::ModelCache>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择包含 embedding-model.json 的本地模型目录")
        .pick_folder(move |folder| {
            let _ = tx.send(folder.map(|path| path.to_string()));
        });
    let Some(selected) = rx.await.map_err(|_| "模型目录选择失败")? else {
        return Ok(None);
    };
    let _guard = super::nlp::DOWNLOAD.lock().await;
    crate::blocking::run(move || import_package(&cache, Path::new(&selected)).map(Some)).await?
}
#[tauri::command]
pub async fn nlp_embedding_validate(
    cache: tauri::State<'_, super::nlp_embedding_cache::EmbeddingVerifiedCache>,
    model: String,
    fingerprint: String,
    error: Option<String>,
) -> Result<super::nlp_embedding_cache::ModelCache, crate::error::AppError> {
    nlp_embedding_validate_cmd_inner(cache.inner().clone(), model, fingerprint, error)
        .await
        .map_err(crate::error::AppError::InvalidInput)
}
async fn nlp_embedding_validate_cmd_inner(
    cache: super::nlp_embedding_cache::EmbeddingVerifiedCache,
    model: String,
    fingerprint: String,
    error: Option<String>,
) -> Result<super::nlp_embedding_cache::ModelCache, String> {
    let _guard = super::nlp::DOWNLOAD.lock().await;
    crate::blocking::run(move || {
        let spec = model_spec(&model)?;
        if !spec.local || spec.fingerprint != fingerprint { return Err("本地模型验证身份不一致".into()); }
        let path = registry_directory()?.join(format!("{}.validation.json", spec.revision)); regular(&path)?;
        let error = error.map(|message| message.chars().take(4000).collect::<String>());
        let record = serde_json::json!({ "fingerprint": fingerprint, "verified": error.is_none(), "error": error });
        fs::write(&path, serde_json::to_vec(&record).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        super::nlp_embedding_cache::inspect(&cache, &model, true)
    }).await?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn builtins_pin_inference_protocol_and_reject_unknown_ids() {
        let e5 = model_spec("Xenova/multilingual-e5-small").unwrap();
        assert_eq!(e5.query_prefix, "query: ");
        assert_eq!(e5.special_tokens, [0, 2]);
        assert!(e5.fingerprint.contains("q8:mean"));
        assert!(model_spec("local/../../secret").is_err());
        assert!(model_spec("unknown/model").is_err());
    }
    #[test]
    fn manifest_rejects_unknown_fields_and_invalid_protocols() {
        assert!(serde_json::from_str::<ImportManifest>(r#"{"schemaVersion":1,"label":"x","dimensions":384,"maxTokens":512,"pooling":"mean","trust_remote_code":true}"#).is_err());
        let mut model = model_spec("Xenova/all-MiniLM-L6-v2").unwrap();
        model.dimensions = 8193;
        assert!(validate_spec(&model).is_err());
        model.dimensions = 768;
        model.pooling = "custom".into();
        assert!(validate_spec(&model).is_err());
    }
    fn package_fixture() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "lml-embedding-package-test-{:x}",
            rand::random::<u64>()
        ));
        fs::create_dir_all(path.join("onnx")).unwrap();
        fs::write(path.join("embedding-model.json"), br#"{"schemaVersion":1,"label":"local-model","dimensions":16,"maxTokens":32,"pooling":"mean"}"#).unwrap();
        fs::write(
            path.join("config.json"),
            br#"{"model_type":"bert","hidden_size":16,"max_position_embeddings":32}"#,
        )
        .unwrap();
        fs::write(
            path.join("tokenizer_config.json"),
            br#"{"tokenizer_class":"BertTokenizer","model_max_length":32}"#,
        )
        .unwrap();
        fs::write(path.join("tokenizer.json"), br###"{"version":"1.0","truncation":null,"padding":null,"added_tokens":[],"normalizer":{"type":"BertNormalizer","clean_text":true,"handle_chinese_chars":true,"strip_accents":null,"lowercase":true},"pre_tokenizer":{"type":"BertPreTokenizer"},"post_processor":{"type":"BertProcessing","sep":["[SEP]",3],"cls":["[CLS]",2]},"decoder":{"type":"WordPiece","prefix":"##","cleanup":true},"model":{"type":"WordPiece","unk_token":"[UNK]","continuing_subword_prefix":"##","max_input_chars_per_word":100,"vocab":{"[PAD]":0,"[UNK]":1,"[CLS]":2,"[SEP]":3,"local":4,"embedding":5,"validation":6}}}"###).unwrap();
        fs::write(
            path.join("onnx/model_quantized.onnx"),
            b"runtime-validation-is-required",
        )
        .unwrap();
        path
    }
    #[test]
    fn package_identity_covers_model_bytes_and_configuration_and_derives_boundaries() {
        let path = package_fixture();
        let (first, _) = validate_package(&path).unwrap();
        assert_eq!(first.special_tokens, [2, 3]);
        assert_eq!(first.dimensions, 16);
        assert!(first.id.starts_with("local/"));
        assert_eq!(
            validate_package(&path).unwrap().0.fingerprint,
            first.fingerprint
        );
        fs::write(path.join("onnx/model_quantized.onnx"), b"different-weights").unwrap();
        assert_ne!(
            validate_package(&path).unwrap().0.fingerprint,
            first.fingerprint
        );
        fs::write(
            path.join("config.json"),
            br#"{"model_type":"bert","hidden_size":17,"max_position_embeddings":32}"#,
        )
        .unwrap();
        assert!(validate_package(&path).unwrap_err().contains("不一致"));
    }
    #[test]
    fn package_rejects_custom_code_configuration_before_copying() {
        let path = package_fixture();
        fs::write(path.join("config.json"), br#"{"model_type":"bert","hidden_size":16,"max_position_embeddings":32,"auto_map":{"AutoModel":"custom.Model"}}"#).unwrap();
        assert!(validate_package(&path).unwrap_err().contains("auto_map"));
    }
    #[test]
    fn hub_provenance_is_retained_and_changes_the_content_identity() {
        let path = package_fixture();
        let original = validate_package(&path).unwrap().0;
        let manifest_path = path.join("embedding-model.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        manifest["hub"] = serde_json::json!({"repository":"team/custom-model","revision":"a".repeat(40),"weightFile":"onnx/model_q8.onnx"});
        fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        let first = validate_package(&path).unwrap().0;
        assert_eq!(first.hub.as_ref().unwrap().repository, "team/custom-model");
        assert_ne!(first.fingerprint, original.fingerprint);
        manifest["hub"]["revision"] = serde_json::json!("b".repeat(40));
        fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        assert_ne!(
            validate_package(&path).unwrap().0.fingerprint,
            first.fingerprint
        );
        manifest["hub"]["weightFile"] = serde_json::json!("../../private");
        fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        assert!(validate_package(&path).unwrap_err().contains("来源"));
    }
}
