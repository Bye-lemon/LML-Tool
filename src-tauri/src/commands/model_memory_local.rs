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

fn read_safetensors_header(path: &Path) -> Result<Value, String> {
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
    Ok(Params {
        context: requested_context,
        batch,
        weight_dtype: weight_dtype.to_owned(),
        kv_dtype: kv_dtype.to_owned(),
        gpu_gib,
    })
}

fn estimate_safetensors(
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
    let auto_kv = match configured_dtype {
        "float32" => "F32",
        "float16" | "half" => "F16",
        "bfloat16" => "BF16",
        _ => dominant.as_str(),
    }
    .to_owned();
    assemble(Assembly {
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
        weight_dtype: params.weight_dtype.clone(),
        kv_dtype: params.kv_dtype.clone(),
        requested_context: params.context,
        batch: params.batch,
        gpu_gib: params.gpu_gib,
        encoder,
        warnings,
        notes: vec![
            "权重按本地 Safetensors 头部统计，未读取权重数据。".into(),
            "KV 缓存按层类型、上下文与批大小计算，未计分页与对齐填充。".into(),
            "运行时开销按单卡 vLLM 经验模型估算，实际取决于引擎、内核与并行策略。".into(),
        ],
    })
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
        warnings,
        notes: vec![
            "权重按本地 GGUF 张量偏移与文件大小统计，未读取权重数据。".into(),
            "KV 缓存按 GGUF 元数据的层数、KV 头数与上下文计算。".into(),
            "运行时开销按单卡 vLLM 经验模型估算，llama.cpp 的实际预留不同。".into(),
        ],
    })
}

pub async fn estimate(request: &Value) -> Result<Value, String> {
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
    let safetensors = files.iter().any(|(name, _)| name.ends_with(".safetensors"));
    let gguf = files.iter().any(|(name, _)| name.ends_with(".gguf"));
    if safetensors && gguf {
        return Err("目录同时包含 Safetensors 与 GGUF 权重，请分别放入独立目录".into());
    }
    if safetensors {
        return estimate_safetensors(&root, &files, &params);
    }
    if gguf {
        return estimate_gguf(&root, &files, &params);
    }
    if files.iter().any(|(name, _)| name.ends_with(".onnx")) {
        return Err("本地 ONNX 估算暂未开放；请先使用远程 ONNX 估算".into());
    }
    Err("目录中没有 Safetensors 或 GGUF 权重".into())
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

    #[tokio::test]
    async fn reads_a_local_safetensors_directory() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("local-memory-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_model(&dir);
        let result = estimate(&json!({
            "path": dir.to_string_lossy(),
            "contextLength": 128,
            "batchSize": 1
        }))
        .await
        .unwrap();
        assert_eq!(result["source"], "local");
        assert_eq!(result["format"], "safetensors");
        assert_eq!(result["parameters"], 1024);
        assert_eq!(result["contextLength"], 128);
        assert!(result["total"].as_u64().unwrap() > 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn rejects_a_relative_path_before_touching_the_filesystem() {
        let error = estimate(&json!({"path": "relative/model"}))
            .await
            .unwrap_err();
        assert!(error.contains("绝对路径"));
    }
}
