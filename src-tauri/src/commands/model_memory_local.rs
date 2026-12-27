//! Offline estimation from a local model directory. Read-only: headers and config only.
use super::*;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_FILES: usize = 20_000;
const MAX_DEPTH: usize = 4;

fn display_path(root: &Path) -> String {
    root.to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string()
}

fn collect_files(
    root: &Path,
    directory: &Path,
    depth: usize,
    files: &mut Vec<(String, u64)>,
) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Ok(());
    }
    let entries = fs::read_dir(directory)
        .map_err(|error| format!("读取目录 {} 失败：{error}", directory.display()))?;
    for entry in entries {
        let entry = entry.map_err(|error| format!("读取目录项失败：{error}"))?;
        let file_type = entry
            .file_type()
            .map_err(|error| format!("读取文件类型失败：{error}"))?;
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') && name != "." && name != ".." {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            collect_files(root, &path, depth + 1, files)?;
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        let metadata = entry
            .metadata()
            .map_err(|error| format!("读取文件大小失败：{error}"))?;
        if metadata.len() < 8 {
            continue;
        }
        let relative = path
            .strip_prefix(root)
            .map_err(|_| "本地文件不在所选目录内")?;
        let relative = relative
            .components()
            .map(|part| part.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        files.push((relative, metadata.len()));
        if files.len() > MAX_FILES {
            return Err(format!(
                "本地目录文件超过 {MAX_FILES} 个，无法在合理时间内扫描"
            ));
        }
    }
    Ok(())
}

fn read_json(path: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(path)
        .map_err(|error| format!("读取 {} 失败：{error}", path.display()))?;
    serde_json::from_str(&text)
        .map_err(|error| format!("{} 不是有效 JSON：{error}", path.display()))
}

#[cfg(test)]
thread_local! {
    static HEADER_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn read_safetensors_header(path: &Path) -> Result<Value, String> {
    #[cfg(test)]
    HEADER_READS.with(|count| count.set(count.get() + 1));
    let mut file =
        fs::File::open(path).map_err(|error| format!("读取 {} 失败：{error}", path.display()))?;
    let mut prefix = [0u8; 8];
    file.read_exact(&mut prefix)
        .map_err(|error| format!("{} 头部不完整：{error}", path.display()))?;
    let length = u64::from_le_bytes(prefix);
    if length == 0 || length > 24 * 1024 * 1024 {
        return Err(format!(
            "{} 的头部长度无效或超过 24 MiB 限制",
            path.display()
        ));
    }
    let mut header = vec![0u8; length as usize];
    file.read_exact(&mut header)
        .map_err(|error| format!("{} 头部不完整：{error}", path.display()))?;
    serde_json::from_slice(&header)
        .map_err(|error| format!("{} 的头部不是有效 JSON：{error}", path.display()))
}

fn read_gguf_header(path: &Path, size: u64) -> Result<gguf::Header, String> {
    let mut limit = 1u64 << 20;
    loop {
        let file = fs::File::open(path)
            .map_err(|error| format!("读取 {} 失败：{error}", path.display()))?;
        let mut bytes = Vec::new();
        file.take(limit.min(size))
            .read_to_end(&mut bytes)
            .map_err(|error| format!("读取 {} 失败：{error}", path.display()))?;
        match gguf::parse(&bytes) {
            Ok(header) => return Ok(header),
            Err(gguf::ParseError::Truncated) if limit < size => {
                if limit >= 24 * 1024 * 1024 {
                    return Err(format!("{}：GGUF 头部超过 24 MiB 限制", path.display()));
                }
                limit = (limit * 4).min(24 * 1024 * 1024);
            }
            Err(gguf::ParseError::Truncated) => {
                return Err(format!("{}：GGUF 头部不完整", path.display()));
            }
            Err(gguf::ParseError::Invalid(error)) => {
                return Err(format!("{}：GGUF 头部无效（{error}）", path.display()));
            }
        }
    }
}

struct Params {
    context: u64,
    batch: u64,
    weight_dtype: String,
    kv_dtype: String,
    gpu_gib: Option<f64>,
    engine: kv::Engine,
    tp: u64,
    batched: u64,
    speculative: u64,
    state_capacity: u64,
}

fn params(request: &Value) -> Result<Params, String> {
    let batch = request["batchSize"].as_u64().unwrap_or(1).clamp(1, 256);
    let requested_context = request["contextLength"]
        .as_u64()
        .filter(|value| *value >= 32)
        .unwrap_or(0);
    if request["contextLength"].as_u64().is_some() && requested_context == 0 {
        return Err("上下文长度至少为 32".into());
    }
    let weight_dtype = request["weightDtype"].as_str().unwrap_or("auto");
    if !matches!(weight_dtype, "auto" | "bf16" | "fp16" | "fp32") {
        return Err("权重精度仅支持 auto、bf16、fp16、fp32".into());
    }
    let kv_dtype = request["kvCacheDtype"].as_str().unwrap_or("auto");
    if !matches!(kv_dtype, "auto" | "bf16" | "fp16" | "fp8") {
        return Err("KV 精度仅支持 auto、bf16、fp16、fp8".into());
    }
    let gpu_gib = request["gpuMemory"].as_f64().filter(|value| *value > 0.0);
    if request["gpuMemory"].as_f64().is_some() && gpu_gib.is_none() {
        return Err("GPU 显存必须为正数（GiB）".into());
    }
    if gpu_gib.is_some_and(|value| value > 4096.0) {
        return Err("GPU 显存上限为 4096 GiB".into());
    }
    let engine = match request["engine"].as_str().unwrap_or("vllm") {
        "sglang" => kv::Engine::Sglang,
        "vllm" | "" => kv::Engine::Vllm,
        other => return Err(format!("引擎仅支持 vllm 或 sglang，收到 {other}")),
    };
    let tp = request["tensorParallel"].as_u64().unwrap_or(1);
    if !(1..=64).contains(&tp) {
        return Err("张量并行度需为 1 到 64 的整数".into());
    }
    let batched = match request["maxNumBatchedTokens"].as_u64() {
        Some(value) if (256..=131_072).contains(&value) => value,
        Some(_) => return Err("训批 token 数需为 256 到 131072 的整数".into()),
        None => kv::default_batched(engine, gpu_gib.unwrap_or(80.0)),
    };
    let speculative = request["numSpeculativeTokens"].as_u64().unwrap_or(0);
    if speculative > 16 {
        return Err("投机解码 token 数上限为 16".into());
    }
    let state_capacity = request["stateCapacity"].as_u64().unwrap_or(0);
    if state_capacity > 8192 {
        return Err("状态槽位数上限为 8192，0 表示跟随批大小".into());
    }
    Ok(Params {
        context: requested_context,
        batch,
        weight_dtype: weight_dtype.to_owned(),
        kv_dtype: kv_dtype.to_owned(),
        gpu_gib,
        engine,
        tp,
        batched,
        speculative,
        state_capacity,
    })
}

fn estimate_safetensors(
    memory_cache: &ModelMemoryCache,
    root: &Path,
    files: &[(String, u64)],
    params: &Params,
) -> Result<Value, String> {
    let shards: Vec<(String, u64)> = files
        .iter()
        .filter(|(name, size)| name.ends_with(".safetensors") && *size >= 8)
        .cloned()
        .collect();
    if shards.is_empty() {
        return Err("本地目录中没有 Safetensors 权重".into());
    }
    if shards.len() > 64 {
        return Err("Safetensors 分片超过 64 个，无法在合理时间内只读取头部".into());
    }
    let mut warnings: Vec<String> = Vec::new();
    let mut selected = shards.clone();
    if let Some((index_file, _)) = files
        .iter()
        .find(|(name, _)| name.ends_with(".safetensors.index.json"))
    {
        match read_json(&root.join(index_file)) {
            Ok(index) => {
                let listed: std::collections::HashSet<&str> = index["weight_map"]
                    .as_object()
                    .map(|map| map.values().filter_map(Value::as_str).collect())
                    .unwrap_or_default();
                let filtered: Vec<(String, u64)> = shards
                    .iter()
                    .filter(|(name, _)| listed.contains(name.as_str()))
                    .cloned()
                    .collect();
                if filtered.is_empty() {
                    warnings.push(format!(
                        "{index_file} 未列出可读取的分片，已按目录中的 Safetensors 统计。"
                    ));
                } else {
                    selected = filtered;
                }
            }
            Err(_) => warnings.push(format!(
                "{index_file} 读取失败，已按目录中的 Safetensors 统计。"
            )),
        }
    } else if shards.len() > 1 {
        warnings.push("目录包含多个 Safetensors 文件且没有索引，已合并统计。".into());
    }

    let key = local_model_key(root, "safetensors", &selected);
    if let Some(model) = cached_model(memory_cache, &key) {
        return assemble(apply_workload(
            model,
            &params.weight_dtype,
            &params.kv_dtype,
            params.context,
            params.batch,
            params.gpu_gib,
            params.engine,
            params.tp,
            params.batched,
            params.state_capacity,
            params.speculative,
        ));
    }

    let config_value = read_json(&root.join("config.json"))
        .map_err(|_| "本地目录缺少 config.json，无法识别模型结构".to_string())?;
    let text = text_root(&config_value);
    let shape = model_shape(text, &config_value)?;
    let is_generative = generative(&config_value, text);
    if !is_generative {
        warnings.push(
            "未识别为生成式模型，KV 缓存按 0 计；嵌入与分类模型只统计权重与运行时开销。".into(),
        );
    }
    let encoder = if shape.vision || config_value.get("audio_config").is_some() {
        let processor = read_json(&root.join("preprocessor_config.json")).unwrap_or(Value::Null);
        encoder_config(&config_value, &processor)
    } else {
        None
    };
    if shape.vision && encoder.is_none() {
        warnings.push("目录包含视觉塔，但未能识别图像尺寸；编码器运行时开销未计入。".into());
    }
    if shape.linear_layers {
        warnings.push("含线性注意力/状态空间层：其状态缓存未计入，估算结果可能偏低。".into());
    }
    if shape.mla_rank.is_some() {
        warnings.push("检测到 MLA 缓存（kv_lora_rank），按单潜向量估算。".into());
    }

    let mut weights = Weights::default();
    let mut tensor_count = 0usize;
    for (name, _) in &selected {
        let header = read_safetensors_header(&root.join(name))?;
        let (part, count) = header_weights(&header)?;
        weights.merge(&part);
        tensor_count += count;
    }
    let dominant = weights
        .dtypes
        .iter()
        .filter(|(dtype, _)| float_bytes(dtype).is_some())
        .max_by_key(|(_, entry)| entry.bytes)
        .map(|(dtype, _)| dtype.clone())
        .unwrap_or_else(|| "BF16".into());
    let configured_dtype = text["torch_dtype"]
        .as_str()
        .or_else(|| text["dtype"].as_str())
        .unwrap_or("");
    let auto_kv = if text.get("compress_ratios").is_some() {
        "F8_E4M3".to_owned()
    } else if text.get("dsa_config").is_some() && text.get("kv_lora_rank").is_some() {
        "FP8_DS_MLA".to_owned()
    } else {
        match configured_dtype {
            "float32" => "F32",
            "float16" | "half" => "F16",
            "bfloat16" => "BF16",
            _ => dominant.as_str(),
        }
        .to_owned()
    };
    let mut plan = kv::Plan::from_config(text, &config_value)?;
    plan.set_speculative(params.speculative);
    if shape.linear_layers && plan.kinds().state == 0 {
        warnings.push(
            "含线性注意力/状态空间层，但未读到状态维度：状态缓存按 0 计，结果可能偏低。".into(),
        );
    }
    let model = {
        let model = Assembly {
            source: "local".into(),
            repository: display_path(root),
            revision: "local".into(),
            format: "safetensors",
            model_type: text["model_type"].as_str().unwrap_or("unknown").to_owned(),
            architecture: config_value["architectures"]
                .as_array()
                .and_then(|items| items.first())
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned(),
            quantization: None,
            weights,
            tensors: tensor_count,
            shape,
            generative: is_generative,
            auto_kv,
            plan: Some(plan),
            encoder,
            warnings,
            notes: vec![
                "权重按本地 Safetensors 头部统计，未读取权重数据。".into(),
                "KV 缓存按层类型、页对齐、上下文与批大小计算，含状态层与压缩注意力。".into(),
                "运行时开销按所选引擎的分段经验模型估算，实际取决于内核版本与并行策略。".into(),
            ],
            weight_dtype: "auto".into(),
            kv_dtype: "auto".into(),
            requested_context: 0,
            batch: 1,
            gpu_gib: None,
            engine: kv::Engine::Vllm,
            tp: 1,
            batched: kv::default_batched(kv::Engine::Vllm, 80.0),
            state_capacity: 0,
        };
        remember_model(memory_cache, key, &model);
        model
    };
    assemble(apply_workload(
        model,
        &params.weight_dtype,
        &params.kv_dtype,
        params.context,
        params.batch,
        params.gpu_gib,
        params.engine,
        params.tp,
        params.batched,
        params.state_capacity,
        params.speculative,
    ))
}

/// Cache key for a local model: names, sizes and mtimes keep edits from being masked.
fn local_model_key(root: &Path, format: &str, files: &[(String, u64)]) -> String {
    let mut parts = vec![
        "local-model".to_owned(),
        display_path(root),
        format.to_owned(),
    ];
    for (name, size) in files {
        let stamp = fs::metadata(root.join(name))
            .and_then(|meta| meta.modified())
            .map(|time| {
                time.duration_since(std::time::UNIX_EPOCH)
                    .map(|elapsed| elapsed.as_secs())
                    .unwrap_or(0)
            })
            .unwrap_or(0);
        parts.push(format!("{name}:{size}:{stamp}"));
    }
    parts.join("\u{1f}")
}

/// Context sweep for a local directory; repeated calls reuse OS caches only.
pub async fn sweep(memory_cache: &ModelMemoryCache, request: &Value) -> Result<Value, String> {
    let base = estimate(memory_cache, request).await?;
    let declared = base["contextLength"].as_u64().unwrap_or(0);
    if declared < 64 {
        return Ok(json!({"points": [], "declaredTokens": declared}));
    }
    let steps = 12u64;
    let mut points = Vec::new();
    for index in 1..=steps {
        let tokens =
            ((declared as f64 * index as f64 / steps as f64).round() as u64).clamp(32, declared);
        let mut retry = request.clone();
        retry["contextLength"] = json!(tokens);
        if let Ok(value) = estimate(memory_cache, &retry).await {
            points.push(json!({
                "tokens": tokens,
                "total": value["total"],
                "kv": value["kvCache"]["bytes"]
            }));
        }
    }
    Ok(json!({
        "points": points,
        "declaredTokens": declared,
        "recommendedGpuMemory": base["recommendedGpuMemory"]
    }))
}

pub async fn estimate(memory_cache: &ModelMemoryCache, request: &Value) -> Result<Value, String> {
    let raw = request["path"]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or("请选择本地模型目录")?;
    let candidate = PathBuf::from(raw);
    if !candidate.is_absolute() {
        return Err("本地模型目录必须是绝对路径".into());
    }
    let root = candidate
        .canonicalize()
        .map_err(|error| format!("无法访问本地目录：{error}"))?;
    if !root.is_dir() {
        return Err("所选路径不是目录".into());
    }
    let params = params(request)?;
    let mut files = Vec::new();
    collect_files(&root, &root, 0, &mut files)?;
    if files.is_empty() {
        return Err("目录中没有可读取的模型文件".into());
    }
    if files.iter().any(|(name, _)| name == "model_index.json") {
        return Err("暂不支持 Diffusers 管线的显存估算".into());
    }
    let safetensors = files.iter().any(|(name, _)| name.ends_with(".safetensors"));
    let gguf = files.iter().any(|(name, _)| name.ends_with(".gguf"));
    if safetensors && gguf {
        return Err("目录同时包含 Safetensors 与 GGUF 权重，请分别放入独立目录".into());
    }
    if safetensors {
        return estimate_safetensors(memory_cache, &root, &files, &params);
    }
    if gguf {
        return estimate_gguf(&root, &files, &params);
    }
    if files.iter().any(|(name, _)| name.ends_with(".onnx")) {
        return estimate_onnx(&root, &files, &params);
    }
    Err("目录中没有 Safetensors、GGUF 或 ONNX 权重".into())
}

fn estimate_gguf(root: &Path, files: &[(String, u64)], params: &Params) -> Result<Value, String> {
    if params.weight_dtype != "auto" {
        return Err("GGUF 量化权重不支持精度转换，请将权重精度设为自动".into());
    }
    let chosen = select_gguf(files)?;
    let mut weights = Weights::default();
    let mut tensor_count = 0usize;
    let mut shape: Option<Shape> = None;
    let mut model_type = String::new();
    let mut architecture = String::new();
    let mut alignment = 32u64;
    let mut file_type: Option<u64> = None;
    let mut warnings: Vec<String> = Vec::new();
    if files
        .iter()
        .any(|(name, _)| name.to_lowercase().contains("mmproj"))
    {
        warnings.push(
            "目录包含 mmproj 视觉投影文件；其权重与运行时开销未计入，多模态输入会更高。".into(),
        );
    }
    for (name, size) in &chosen {
        let header = read_gguf_header(&root.join(name), *size)?;
        if shape.is_none() {
            model_type = gguf_string(&header, "general.architecture").unwrap_or_default();
            architecture =
                gguf_string(&header, "general.name").unwrap_or_else(|| model_type.clone());
            alignment = gguf_alignment(&header);
            file_type = gguf_uint(&header, "general.file_type");
            let (built, mut shape_warnings) = gguf_shape(&header)?;
            warnings.append(&mut shape_warnings);
            shape = Some(built);
        }
        let data_start = align(header.consumed as u64, alignment);
        let available = size
            .checked_sub(data_start)
            .ok_or_else(|| format!("{name} 小于 GGUF 头部长度"))?;
        let mut tensors = header.tensors;
        if tensors.is_empty() {
            return Err(format!("{name} 的 GGUF 头部不含张量"));
        }
        tensors.sort_by_key(|tensor| tensor.offset);
        for (index, tensor) in tensors.iter().enumerate() {
            let end = tensors
                .get(index + 1)
                .map(|next| next.offset)
                .unwrap_or(available);
            if end <= tensor.offset || end > available {
                return Err(format!("{name} 的张量偏移无效"));
            }
            let params = tensor
                .dims
                .iter()
                .try_fold(1u64, |total, dim| total.checked_mul(*dim))
                .ok_or_else(|| format!("{name} 的张量元素数超出范围"))?;
            weights.add(ggml_label(tensor.kind), params, end - tensor.offset);
            tensor_count += 1;
        }
    }
    let shape = shape.ok_or("本地目录没有可读取的 GGUF 权重")?;
    let dominant = weights
        .dtypes
        .iter()
        .max_by_key(|(_, entry)| entry.bytes)
        .map(|(label, _)| label.clone())
        .unwrap_or_else(|| "GGUF".into());
    let quantization = file_type
        .map(gguf_file_type)
        .filter(|label| *label != "GGUF")
        .map(str::to_owned)
        .unwrap_or(dominant);
    let generative = gguf_generative(&model_type);
    if super::gguf_state_layers(&model_type) {
        warnings.push(
            "GGUF 元数据未声明逐层类型：若含线性注意力或状态空间层，其状态缓存未计入，结果可能偏低。"
                .into(),
        );
    }
    assemble(Assembly {
        source: "local".into(),
        repository: display_path(root),
        revision: "local".into(),
        format: "gguf",
        model_type,
        architecture,
        quantization: Some(quantization),
        weights,
        tensors: tensor_count,
        shape,
        generative,
        auto_kv: "F16".into(),
        weight_dtype: params.weight_dtype.clone(),
        kv_dtype: params.kv_dtype.clone(),
        requested_context: params.context,
        batch: params.batch,
        gpu_gib: params.gpu_gib,
        encoder: None,
        plan: None,
        engine: params.engine,
        tp: params.tp,
        batched: params.batched,
        state_capacity: params.state_capacity,
        warnings,
        notes: vec![
            "权重按本地 GGUF 张量偏移与文件大小统计，未读取权重数据。".into(),
            "KV 缓存按 GGUF 元数据的层数、KV 头数与上下文计算。".into(),
            "运行时开销按 llama.cpp 的 compute buffer 与运行时预留口径估算。".into(),
        ],
    })
}

/// Mirrors the remote ONNX path: small graphs are parsed, large ones are size-only.
fn estimate_onnx(root: &Path, files: &[(String, u64)], params: &Params) -> Result<Value, String> {
    let chosen = onnx::select(files)?;
    let mut warnings: Vec<String> = Vec::new();
    let mut weights = Weights::default();
    let mut cache = Vec::new();
    let mut tensors = 0usize;
    let mut large = false;
    for name in &chosen {
        let path = root.join(name);
        let size = files
            .iter()
            .find(|(entry, _)| entry == name)
            .map(|(_, size)| *size)
            .ok_or_else(|| format!("找不到 {name} 的大小"))?;
        if size > 16 * 1024 * 1024 {
            large = true;
            weights.bytes = weights.bytes.saturating_add(size);
            continue;
        }
        let data = fs::read(&path).map_err(|error| format!("读取 {name} 失败：{error}"))?;
        let graph = onnx::parse_model(&data).map_err(|error| format!("{name}：{error}"))?;
        weights.merge(&graph.weights);
        cache.extend(graph.cache);
        tensors += graph.tensors;
    }
    if weights.bytes == 0 {
        return Err("ONNX 文件没有可读取的权重".into());
    }
    let config = fs::read_to_string(root.join("config.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or(Value::Null);
    let declared = number(
        text_root(&config),
        &[
            "max_position_embeddings",
            "max_seq_len",
            "n_positions",
            "seq_length",
            "n_ctx",
        ],
    )
    .filter(|value| *value >= 32);
    let tokens = if params.context > 0 {
        params.context
    } else {
        declared.unwrap_or(2048)
    };
    let (kv, kv_dtype) = if cache.is_empty() {
        (0, "F32".to_owned())
    } else {
        onnx::kv_bytes(&cache, tokens, params.batch)
    };
    if large {
        warnings.push(
            "ONNX 文件大于 16 MiB，未解析计算图：权重按文件大小统计，参数与量化未知。".into(),
        );
    }
    if cache.is_empty() && !large {
        warnings.push("未检测到 KV 缓存输入；仅统计权重，未计推理运行时开销。".into());
    }
    if !cache.is_empty() {
        warnings.push(
            "ONNX 未估算推理运行时开销；推荐显存仅按权重与 KV 的 90% 利用率计算，实际更高。".into(),
        );
    }
    let quantization = weights
        .dtypes
        .iter()
        .max_by_key(|(_, entry)| entry.bytes)
        .map(|(dtype, _)| dtype.clone());
    let total = weights.bytes.saturating_add(kv);
    let recommended = ((total as f64) / UTILIZATION).ceil() as u64;
    let gpu_bytes = params.gpu_gib.map(|value| (value * GIB) as u64);
    let usable = gpu_bytes.map(|value| (value as f64 * UTILIZATION) as u64);
    let fits = usable.map(|usable| total <= usable);
    if fits == Some(false) {
        warnings.push("估算总量超过所选显存的 90% 可用额度。".into());
    }
    let dtypes: Vec<Value> = weights
        .dtypes
        .iter()
        .map(|(dtype, entry)| {
            json!({"dtype": dtype, "bytes": entry.bytes, "parameters": entry.params})
        })
        .collect();
    Ok(json!({
        "source": "local",
        "repository": display_path(root),
        "revision": "local",
        "format": "onnx",
        "quantization": quantization,
        "modelType": "onnx",
        "architecture": chosen.first().cloned().unwrap_or_default(),
        "generative": !cache.is_empty(),
        "parameters": weights.params,
        "tensors": tensors,
        "contextLength": tokens,
        "maxTokens": declared,
        "batchSize": params.batch,
        "weightDtype": "auto",
        "weights": {"bytes": weights.bytes, "parameters": weights.params, "dtypes": dtypes},
        "kvCache": {
            "bytes": kv,
            "dtype": kv_dtype,
            "tokens": tokens,
            "batchSize": params.batch,
            "fullLayers": 0,
            "otherLayers": 0
        },
        "overhead": {"bytes": 0, "activations": 0, "graphs": 0, "runtime": 0, "encoder": 0},
        "total": total,
        "recommendedGpuMemory": recommended,
        "utilization": UTILIZATION,
        "gpuMemoryBytes": gpu_bytes,
        "usableGpuMemoryBytes": usable,
        "fits": fits,
        "warnings": warnings,
        "notes": [
            "权重按本地 ONNX initializer 的维度与元素类型统计，外部数据文件按文件大小计入。",
            "小文件解析计算图；超过 16 MiB 的文件只统计文件大小，参数与量化未知。",
            "ONNX 不计算 vLLM 运行时开销；ONNX Runtime 的实际占用取决于执行提供程序与图优化。"
        ]
    }))
}
#[cfg(test)]
mod tests {
    use super::*;

    fn write_model(dir: &Path) {
        let config = json!({
            "architectures": ["Qwen2ForCausalLM"],
            "model_type": "qwen2",
            "hidden_size": 32,
            "num_hidden_layers": 2,
            "num_attention_heads": 4,
            "num_key_value_heads": 2,
            "intermediate_size": 64,
            "vocab_size": 100,
            "max_position_embeddings": 128,
            "torch_dtype": "bfloat16"
        });
        fs::write(
            dir.join("config.json"),
            serde_json::to_vec(&config).unwrap(),
        )
        .unwrap();
        let header = json!({
            "model.embed_tokens.weight": {
                "dtype": "BF16",
                "shape": [32, 32],
                "data_offsets": [0, 2048]
            }
        });
        let header = serde_json::to_vec(&header).unwrap();
        let mut bytes = (header.len() as u64).to_le_bytes().to_vec();
        bytes.extend(header);
        bytes.extend([0u8; 8]);
        fs::write(dir.join("model.safetensors"), bytes).unwrap();
    }

    #[allow(dead_code)]
    fn write_tensor_file(path: &Path, name: &str, shape: [u64; 2]) {
        let elements = shape[0] * shape[1];
        let header = json!({
            name: {
                "dtype": "BF16",
                "shape": shape,
                "data_offsets": [0, elements * 2]
            }
        });
        let header = serde_json::to_vec(&header).unwrap();
        let mut bytes = (header.len() as u64).to_le_bytes().to_vec();
        bytes.extend(header);
        bytes.extend(std::iter::repeat_n(0u8, (elements * 2) as usize));
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, bytes).unwrap();
    }

    #[tokio::test]
    async fn sweep_ends_at_the_declared_context() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("local-sweep-tail-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_model(&dir);
        let base = json!({"path": dir.to_string_lossy(), "batchSize": 1});
        let cache = ModelMemoryCache::default();
        let single = estimate(&cache, &base).await.unwrap();
        let declared = single["contextLength"].as_u64().unwrap();
        let sweep = sweep(&cache, &base).await.unwrap();
        let points = sweep["points"].as_array().cloned().unwrap_or_default();
        let last = points.last().cloned().unwrap_or_default();
        assert_eq!(last["tokens"].as_u64().unwrap(), declared);
        assert_eq!(
            last["total"].as_u64().unwrap(),
            single["total"].as_u64().unwrap(),
            "the curve must end at the same total as the headline estimate"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn reuses_the_parsed_local_model() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("local-cache-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_model(&dir);
        let base = json!({"path": dir.to_string_lossy(), "contextLength": 128, "batchSize": 1});
        HEADER_READS.with(|count| count.set(0));
        let cache = ModelMemoryCache::default();
        let first = estimate(&cache, &base).await.unwrap();
        let reads = HEADER_READS.with(|count| count.get());
        assert!(reads >= 1);

        let mut second_request = base.clone();
        second_request["contextLength"] = json!(64);
        let second = estimate(&cache, &second_request).await.unwrap();
        assert_eq!(
            HEADER_READS.with(|count| count.get()),
            reads,
            "a workload change must not re-read headers"
        );
        assert!(second["kvCache"]["bytes"].as_u64() < first["kvCache"]["bytes"].as_u64());
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn reads_a_local_safetensors_directory() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("local-memory-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_model(&dir);
        let result = estimate(
            &ModelMemoryCache::default(),
            &json!({
                "path": dir.to_string_lossy(),
                "contextLength": 128,
                "batchSize": 1
            }),
        )
        .await
        .unwrap();
        assert_eq!(result["source"], "local");
        assert_eq!(result["format"], "safetensors");
        assert_eq!(result["parameters"], 1024);
        assert_eq!(result["contextLength"], 128);
        assert!(result["total"].as_u64().unwrap() > 0);
        let _ = fs::remove_dir_all(&dir);
    }

    fn varint(mut value: u64, out: &mut Vec<u8>) {
        loop {
            let byte = (value & 0x7f) as u8;
            value >>= 7;
            if value == 0 {
                out.push(byte);
                break;
            }
            out.push(byte | 0x80);
        }
    }

    fn field(number: u64, payload: &[u8], out: &mut Vec<u8>) {
        varint(number << 3 | 2, out);
        varint(payload.len() as u64, out);
        out.extend_from_slice(payload);
    }

    fn scalar(number: u64, value: u64, out: &mut Vec<u8>) {
        varint(number << 3, out);
        varint(value, out);
    }

    fn onnx_with_weights(dims: &[u64], name: &str) -> Vec<u8> {
        let mut tensor = Vec::new();
        for dim in dims {
            scalar(1, *dim, &mut tensor);
        }
        scalar(2, 1, &mut tensor);
        field(8, name.as_bytes(), &mut tensor);
        let mut graph = Vec::new();
        field(5, &tensor, &mut graph);
        let mut model = Vec::new();
        field(7, &graph, &mut model);
        model
    }

    #[tokio::test]
    async fn reads_a_local_onnx_graph() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("local-onnx-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("config.json"),
            serde_json::to_vec(&json!({"max_position_embeddings": 2048})).unwrap(),
        )
        .unwrap();
        fs::write(dir.join("model.onnx"), onnx_with_weights(&[4, 4], "w")).unwrap();

        let result = estimate(
            &ModelMemoryCache::default(),
            &json!({"path": dir.to_string_lossy()}),
        )
        .await
        .unwrap();
        assert_eq!(result["format"], "onnx");
        assert_eq!(result["parameters"], 16);
        assert_eq!(result["contextLength"], 2048);
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn sweeps_context_for_a_local_directory() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("local-sweep-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_model(&dir);
        let base = json!({"path": dir.to_string_lossy(), "batchSize": 1});
        let sweep = sweep(&ModelMemoryCache::default(), &base).await.unwrap();
        let points = sweep["points"].as_array().cloned().unwrap_or_default();
        assert!(points.len() >= 10);
        let first = points.first().unwrap()["total"].as_u64().unwrap();
        let last = points.last().unwrap()["total"].as_u64().unwrap();
        assert!(last > first);
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn rejects_a_relative_path_before_touching_the_filesystem() {
        let error = estimate(
            &ModelMemoryCache::default(),
            &json!({"path": "relative/model"}),
        )
        .await
        .unwrap_err();
        assert!(error.contains("绝对路径"));
    }
}
