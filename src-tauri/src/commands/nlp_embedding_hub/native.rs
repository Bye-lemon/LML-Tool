//! Disk-backed model packages. Model files never cross the WebView IPC boundary.
use super::*;
use crate::commands::nlp_embedding::regular;
use crate::commands::nlp_embedding_registry::ModelSpec;
use std::{fs, io::Write, path::Path};

pub(crate) const MAX_FILE: u64 = 64 * 1024 * 1024 * 1024;
const MAX_PACKAGE: u64 = 128 * 1024 * 1024 * 1024;
pub(crate) fn safe_file(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 240
        && name.split('/').all(|p| {
            let stem = p.split('.').next().unwrap_or_default().to_ascii_uppercase();
            !p.is_empty()
                && p != "."
                && p != ".."
                && !p.ends_with('.')
                && ![
                    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6",
                    "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7",
                    "LPT8", "LPT9",
                ]
                .contains(&stem.as_str())
        })
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._/".contains(&b))
}
fn backend(name: &str) -> Option<&'static str> {
    if name.ends_with(".gguf") {
        Some("gguf")
    } else if name.ends_with(".safetensors") || name.ends_with(".safetensors.index.json") {
        Some("safetensors")
    } else if name.ends_with(".bin") || name.ends_with(".bin.index.json") {
        Some("pytorch")
    } else if name.ends_with(".onnx") {
        Some("onnx")
    } else {
        None
    }
}
fn stored_weight(name: &str) -> String {
    let root = match backend(name) {
        Some("safetensors") => "model.safetensors",
        Some("pytorch") => "pytorch_model.bin",
        _ => return name.to_owned(),
    };
    format!(
        "{root}{}",
        if name.ends_with(".index.json") {
            ".index.json"
        } else {
            ""
        }
    )
}
pub(super) fn has_weights(list: &Listing) -> bool {
    list.siblings
        .iter()
        .any(|f| backend(&f.rfilename).is_some())
}
fn choose<'a>(list: &'a Listing, selected: Option<&str>) -> Result<&'a RemoteFile, String> {
    if let Some(name) = selected.filter(|s| !s.trim().is_empty()) {
        if name.ends_with(".gguf") && name.contains("-of-") && !name.contains("-00001-of-") {
            return Err("分片 GGUF 请指定 -00001-of- 开头的首个分片，应用会下载其余分片".into());
        }
        return list
            .siblings
            .iter()
            .find(|f| f.rfilename == name && backend(name).is_some() && safe_file(name))
            .ok_or_else(|| "指定的权重文件不存在或格式不支持".into());
    }
    for name in [
        "onnx/model_quantized.onnx",
        "onnx/model_q8.onnx",
        "model.safetensors.index.json",
        "model.safetensors",
        "pytorch_model.bin.index.json",
        "pytorch_model.bin",
        "onnx/model.onnx",
    ] {
        if let Some(file) = list.siblings.iter().find(|f| f.rfilename == name) {
            return Ok(file);
        }
    }
    let mut gguf: Vec<_> = list
        .siblings
        .iter()
        .filter(|f| {
            f.rfilename.ends_with(".gguf")
                && safe_file(&f.rfilename)
                && (!f.rfilename.contains("-of-") || f.rfilename.contains("-00001-of-"))
        })
        .collect();
    gguf.sort_by_key(|f| (f.bytes().unwrap_or(u64::MAX), &f.rfilename));
    gguf.first()
        .copied()
        .ok_or_else(|| "未找到完整模型权重；请填写权重文件路径".into())
}
pub(super) fn should_use(list: &Listing, selected: Option<&str>) -> Result<bool, String> {
    let file = choose(list, selected)?;

    Ok(!WEIGHTS.contains(&file.rfilename.as_str())
        || file.bytes().is_none_or(|n| n > LOCAL_MAX_BYTES))
}
pub(crate) fn is_native(spec: &ModelSpec) -> bool {
    spec.protocol["backend"].as_str().is_some()
}
pub(crate) fn package_files(spec: &ModelSpec) -> Result<Vec<String>, String> {
    if !is_native(spec) {
        return Ok(FILES.iter().map(|v| v.to_string()).collect());
    }
    let files: Vec<String> =
        serde_json::from_value(spec.protocol["files"].clone()).map_err(|_| "模型文件登记无效")?;
    if files.is_empty() || files.len() > 512 || files.iter().any(|f| !safe_file(f)) {
        return Err("模型文件路径登记无效".into());
    }
    Ok(files)
}
pub(crate) fn validate_protocol(spec: &ModelSpec) -> Result<(), String> {
    let kind = spec.protocol["backend"]
        .as_str()
        .ok_or("缺少本机推理后端")?;
    if !["pytorch", "safetensors", "gguf", "onnx"].contains(&kind)
        || spec.protocol["version"] != 1
        || spec.protocol["runtime"] != "lml-native-1"
    {
        return Err("本机推理协议已变化，请重新添加模型".into());
    }
    let files = package_files(spec)?;
    let weight = spec.protocol["weightFile"].as_str().ok_or("缺少权重文件")?;
    if !files.iter().any(|f| f == weight) || backend(weight) != Some(kind) {
        return Err("模型权重与推理后端不一致".into());
    }
    Ok(())
}

pub(super) async fn inspect(
    job: u64,
    repo: String,
    list: Listing,
    host: &str,
    client: &reqwest::Client,
    progress: &mut Progress,
    selected: Option<&str>,
) -> Result<Inspected, String> {
    let weight = choose(&list, selected)?;
    let kind = backend(&weight.rfilename).ok_or("未知权重格式")?;
    if weight.bytes().is_some_and(|n| n == 0 || n > MAX_FILE) {
        return Err("单个权重需为 1 字节至 64 GiB".into());
    }
    let mut configs = Vec::new();
    for name in [
        "config.json",
        "tokenizer.json",
        "tokenizer_config.json",
        "special_tokens_map.json",
        "added_tokens.json",
        "vocab.txt",
        "vocab.json",
        "merges.txt",
        "tokenizer.model",
        "sentencepiece.bpe.model",
        "sentence_bert_config.json",
        "1_Pooling/config.json",
        "config_sentence_transformers.json",
        "modules.json",
    ] {
        if let Some(entry) = list.siblings.iter().find(|f| f.rfilename == name) {
            configs.push((
                name.into(),
                get_file(
                    job,
                    client,
                    (host, &repo, &list.sha),
                    entry,
                    JSON_LIMIT,
                    progress,
                )
                .await?,
            ));
        }
    }
    let value = |name: &str| -> Result<Option<Value>, String> {
        configs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, b)| json(b, name))
            .transpose()
    };
    let (architecture, dimensions, max_tokens, pooling, query_prefix, passage_prefix) = if kind
        == "gguf"
    {
        let meta = gguf_metadata(
            job,
            client,
            resolve_url(host, &repo, &list.sha, &weight.rfilename)?,
        )
        .await?;
        (meta.0, meta.1, meta.2, meta.3, String::new(), String::new())
    } else {
        let mut config = value("config.json")?.ok_or("仓库缺少 config.json")?;
        let tokenizer = value("tokenizer_config.json")?.unwrap_or_else(|| serde_json::json!({}));
        if config.get("auto_map").is_some() || tokenizer.get("auto_map").is_some() {
            return Err("模型要求仓库自定义代码，无法用标准本机运行时加载".into());
        }
        if let Some(modules) = value("modules.json")? {
            check_modules(&modules)?;
        }
        let architecture = config["model_type"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        // Reuse bounded length/prefix parsing without imposing the WASM architecture whitelist.
        if architecture != "xlm-roberta" {
            config["model_type"] = "bert".into();
        }
        if config.get("hidden_size").is_none() {
            config["hidden_size"] = config["d_model"].clone();
        }
        if config.get("max_position_embeddings").is_none() {
            config["max_position_embeddings"] = tokenizer["model_max_length"].clone();
        }
        let mut pool = value("1_Pooling/config.json")?;
        let last = pool
            .as_ref()
            .is_some_and(|p| p["pooling_mode_lasttoken"].as_bool() == Some(true));
        if last {
            let p = pool
                .as_mut()
                .and_then(Value::as_object_mut)
                .ok_or("Pooling 配置无效")?;
            if p.iter().any(|(k, v)| {
                k.starts_with("pooling_mode_")
                    && k != "pooling_mode_lasttoken"
                    && v.as_bool() == Some(true)
            }) {
                return Err("当前仅支持单一 mean、cls 或 last Pooling".into());
            }
            p.insert("pooling_mode_lasttoken".into(), false.into());
            p.insert("pooling_mode_mean_tokens".into(), true.into());
        }
        let (dims, limit, mut pooling, query, passage) = configuration(
            &config,
            &tokenizer,
            value("sentence_bert_config.json")?.as_ref(),
            pool.as_ref(),
            value("config_sentence_transformers.json")?.as_ref(),
        )?;
        if last {
            pooling = Some("last".into());
        }
        (architecture, dims, limit, pooling, query, passage)
    };
    let mut warnings = vec![
        "使用本机 CPU 推理；首次添加会准备隔离的 Python 运行环境，模型大小受磁盘与可用内存约束。"
            .into(),
    ];
    if pooling.is_none() {
        warnings.push("请按模型卡选择 Pooling；未训练为 Embedding 的模型不保证检索效果。".into());
    }
    if kind == "gguf" {
        warnings
            .push("首次安装 GGUF 运行库可能需要编译，请确保已安装 Windows C++ 生成工具。".into());
    }
    if weight.rfilename.ends_with(".index.json") {
        warnings.push("这里显示的是分片索引大小，下载还会包含索引引用的全部权重分片。".into());
    }
    if query_prefix.is_empty() && passage_prefix.is_empty() {
        warnings.push("未识别任务前缀，需要时请按模型卡填写。".into());
    }
    let preview = EmbeddingHubPreview {
        backend: kind.into(),
        repository: repo,
        revision: list.sha.clone(),
        architecture,
        dimensions,
        max_tokens,
        pooling,
        query_prefix,
        passage_prefix,
        weight_file: weight.rfilename.clone(),
        weight_bytes: weight.bytes(),
        warnings,
    };
    Ok(Inspected {
        preview,
        listing: list,
        configs,
    })
}

async fn stream_file(
    job: u64,
    client: &reqwest::Client,
    url: reqwest::Url,
    entry: &RemoteFile,
    path: &Path,
    remaining: u64,
    progress: &mut Progress,
) -> Result<String, String> {
    let limit = MAX_FILE.min(remaining);
    let mut response = cancellable(job, client.get(url).send())
        .await?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let total = response.content_length();
    if total.is_some_and(|n| n == 0 || n > limit)
        || entry.bytes().is_some_and(|n| n == 0 || n > limit)
    {
        return Err("权重为空或超过文件/模型包容量限制".into());
    }
    regular(path)?;
    let parent = path.parent().ok_or("缓存路径无效")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    let mut size = 0_u64;
    let mut hash = Sha256::new();
    while let Some(chunk) = cancellable(job, response.chunk()).await? {
        active(job)?;
        size = size.checked_add(chunk.len() as u64).ok_or("权重大小溢出")?;
        if size > limit {
            return Err("权重超过文件/模型包容量限制".into());
        }
        file.write_all(&chunk)
            .map_err(|e| format!("写入模型失败，请检查剩余磁盘空间：{e}"))?;
        hash.update(&chunk);
        progress.send(
            &EmbeddingDownload {
                job,
                file: entry.rfilename.clone(),
                downloaded: size as usize,
                total,
            },
            false,
        );
    }
    if size == 0 || total.is_some_and(|n| n != size) || entry.bytes().is_some_and(|n| n != size) {
        return Err("权重下载不完整".into());
    }
    let digest = format!("{:x}", crate::hash::hexd(hash.finalize()));
    if entry
        .lfs
        .as_ref()
        .and_then(|v| v.sha256.as_deref())
        .is_some_and(|expected| !expected.eq_ignore_ascii_case(&digest))
    {
        return Err("权重 SHA-256 与仓库不一致".into());
    }
    file.sync_all().map_err(|e| e.to_string())?;
    progress.send(
        &EmbeddingDownload {
            job,
            file: entry.rfilename.clone(),
            downloaded: size as usize,
            total: Some(size),
        },
        true,
    );
    Ok(digest)
}

pub(super) async fn download(
    cache: crate::commands::nlp_embedding_cache::EmbeddingVerifiedCache,
    job: u64,
    request: EmbeddingHubRequest,
    inspected: Inspected,
    client: &reqwest::Client,
    progress: &mut Progress,
) -> Result<ModelCache, String> {
    let preview = inspected.preview;
    if preview.revision != request.revision || request.max_tokens > preview.max_tokens {
        return Err("提交或 Token 上限与检查结果不一致".into());
    }
    let host = origin(&request.source)?;
    let list = inspected.listing;
    let mut configs = inspected.configs;
    let weight = preview.weight_file;
    let kind = backend(&weight).ok_or("未知权重格式")?;
    let mut names = vec![weight.clone()];
    if weight.ends_with(".index.json") {
        let entry = list
            .siblings
            .iter()
            .find(|f| f.rfilename == weight)
            .ok_or("缺少分片索引")?;
        let bytes = get_file(
            job,
            client,
            (host, &preview.repository, &preview.revision),
            entry,
            JSON_LIMIT,
            progress,
        )
        .await?;
        let index = json(&bytes, &weight)?;
        let map = index["weight_map"]
            .as_object()
            .ok_or("分片索引缺少 weight_map")?;
        if map.is_empty() {
            return Err("分片索引为空".into());
        }
        for shard in map.values() {
            let name = shard
                .as_str()
                .filter(|n| safe_file(n))
                .ok_or("分片文件路径无效")?;
            if !(if kind == "safetensors" {
                name.ends_with(".safetensors")
            } else {
                name.ends_with(".bin")
            }) {
                return Err("分片权重格式与索引不一致".into());
            }
            if !names.iter().any(|n| n == name) {
                names.push(name.into());
            }
        }
        configs.push((weight.clone(), bytes));
    } else if let Some((prefix, suffix)) = weight.split_once("-00001-of-") {
        let count: usize = suffix
            .trim_end_matches(".gguf")
            .parse()
            .map_err(|_| "GGUF 分片命名无效")?;
        if !(1..=512).contains(&count) {
            return Err("GGUF 分片数量应为 1–512".into());
        }
        names = (1..=count)
            .map(|i| format!("{prefix}-{i:05}-of-{count:05}.gguf"))
            .collect();
        if names
            .iter()
            .any(|n| !list.siblings.iter().any(|f| &f.rfilename == n))
        {
            return Err("GGUF 分片不完整".into());
        }
    }
    if kind == "onnx" {
        for entry in &list.siblings {
            if entry.rfilename.starts_with("onnx/")
                && (entry.rfilename.ends_with(".onnx_data")
                    || entry.rfilename.ends_with(".onnx.data"))
            {
                names.push(entry.rfilename.clone());
            }
        }
    }
    for (name, _) in &configs {
        if !names.contains(name) {
            names.push(name.clone());
        }
    }
    names.sort();
    names.dedup();
    if names.len() > 512 || names.iter().any(|n| !safe_file(n)) {
        return Err("模型文件清单无效或超过 512 文件".into());
    }
    let entries: Vec<_> = names
        .iter()
        .map(|name| {
            list.siblings
                .iter()
                .find(|e| e.rfilename == *name)
                .ok_or("仓库缺少所需分片")
        })
        .collect::<Result<_, _>>()?;
    if entries
        .iter()
        .try_fold(0_u64, |n, f| n.checked_add(f.bytes().unwrap_or(0)))
        .is_none_or(|n| n > MAX_PACKAGE)
    {
        return Err("模型包预计超过 128 GiB，请选择更小的权重".into());
    }
    let local_weight = stored_weight(&weight);
    let local_names: Vec<_> = names
        .iter()
        .map(|name| {
            if name == &weight {
                local_weight.clone()
            } else {
                name.clone()
            }
        })
        .collect();
    if local_names
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len()
        != local_names.len()
    {
        return Err("权重归档文件名与其他文件冲突".into());
    }
    let protocol = serde_json::json!({"version":1,"runtime":"lml-native-1","backend":kind,"files":local_names,"weightFile":local_weight,"normalized":true,"device":"cpu","batchSize":if kind == "gguf" { 32 } else { 1 },"truncationSide":"right"});
    if serde_json::to_vec(&protocol)
        .map_err(|e| e.to_string())?
        .len()
        > 24 * 1024
    {
        return Err("模型文件清单超过登记容量，请选择较少分片的模型".into());
    }
    let identity = serde_json::json!({"repository":preview.repository,"protocol":protocol,"commit":preview.revision,"maxTokens":request.max_tokens,"pooling":request.pooling,"queryPrefix":request.query_prefix,"passagePrefix":request.passage_prefix});
    let root = crate::commands::nlp_cache::cache_root()?.join("embeddings");
    regular(&root)?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let stage = root.join(format!("stage-{job}-{stamp}"));
    regular(&stage)?;
    fs::create_dir(&stage).map_err(|e| e.to_string())?;
    // Owned staging directory is removed on completion/error; existing packages are never overwritten.
    let result = async {
        let mut written = 0_u64;
        let mut fingerprint = Sha256::new();
        fingerprint.update(serde_json::to_vec(&identity).map_err(|e| e.to_string())?);
        for entry in entries {
            active(job)?;
            let path = stage.join(if entry.rfilename == weight {
                &local_weight
            } else {
                &entry.rfilename
            });
            let digest =
                if let Some((_, bytes)) = configs.iter().find(|(n, _)| *n == entry.rfilename) {
                    fs::create_dir_all(path.parent().ok_or("模型路径无效")?)
                        .map_err(|e| e.to_string())?;
                    fs::write(&path, bytes).map_err(|e| e.to_string())?;
                    format!("{:x}", crate::hash::hexd(Sha256::digest(bytes)))
                } else {
                    stream_file(
                        job,
                        client,
                        resolve_url(
                            host,
                            &preview.repository,
                            &preview.revision,
                            &entry.rfilename,
                        )?,
                        entry,
                        &path,
                        MAX_PACKAGE - written,
                        progress,
                    )
                    .await?
                };
            written += fs::metadata(&path).map_err(|e| e.to_string())?.len();
            if written > MAX_PACKAGE {
                return Err("模型包超过 128 GiB".into());
            }
            fingerprint.update(entry.rfilename.as_bytes());
            fingerprint.update(digest.as_bytes());
            fs::write(
                path.with_file_name(format!(
                    "{}.sha256",
                    path.file_name().unwrap_or_default().to_string_lossy()
                )),
                digest,
            )
            .map_err(|e| e.to_string())?;
        }
        active(job)?;
        let hash = format!("{:x}", crate::hash::hexd(fingerprint.finalize()));
        let spec = ModelSpec {
            id: format!("local/{hash}"),
            revision: hash.clone(),
            label: preview.repository.clone(),
            dimensions: preview.dimensions,
            max_tokens: request.max_tokens,
            pooling: request.pooling,
            prefix: !request.query_prefix.is_empty(),
            query_prefix: request.query_prefix,
            passage_prefix: request.passage_prefix,
            special_tokens: [0, 0],
            fingerprint: hash,
            local: true,
            protocol,
            hub: Some(HubOrigin {
                repository: preview.repository.clone(),
                revision: preview.revision.clone(),
                weight_file: weight,
            }),
        };
        validate_protocol(&spec)?;
        let target = crate::commands::nlp_embedding_cache::directory_for(&spec)?;
        if target.exists() {
            return crate::commands::nlp_embedding_cache::inspect(&cache, &spec.id, true).map_err(
                |_| "相同模型缓存已存在但不完整，请先在模型管理中查看并删除损坏缓存后重试".into(),
            );
        }
        let dir = registry::registry_directory()?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let record = dir.join(format!("{}.json", spec.revision));
        regular(&record)?;
        let record_stage = stage.join("registration.json");
        fs::write(
            &record_stage,
            serde_json::to_vec_pretty(&spec).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        fs::rename(&record_stage, &record).map_err(|e| e.to_string())?;
        if let Err(error) = fs::rename(&stage, &target) {
            let _ = fs::remove_file(record);
            return Err(error.to_string());
        }
        crate::commands::nlp_embedding_cache::inspect(&cache, &spec.id, true)
    }
    .await;
    if stage.exists() {
        let _ = fs::remove_dir_all(&stage);
    }
    result
}

#[path = "native/gguf.rs"]
mod gguf;
use gguf::gguf_metadata;
#[path = "native/resident.rs"]
pub(super) mod resident;
#[path = "native/runtime.rs"]
pub(super) mod runtime;
#[cfg(test)]
#[path = "native/tests.rs"]
mod tests;
