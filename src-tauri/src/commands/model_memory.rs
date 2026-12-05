//! Inference memory estimate: weights, KV cache and runtime overhead.
//! The method follows the public hf-mem project (MIT, Alvaro Bartolome); see README.
//! Only Safetensors headers are read, via HTTP Range requests. Weights are never downloaded.
use super::*;
use std::collections::BTreeMap;

#[path = "model_memory_diffusers.rs"]
mod diffusers;
#[path = "model_memory_gguf.rs"]
mod gguf;
#[path = "model_memory_local.rs"]
mod local;
#[path = "model_memory_onnx.rs"]
mod onnx;

const GIB: f64 = 1073741824.0;
const MIB: f64 = 1048576.0;
const UTILIZATION: f64 = 0.90;

#[derive(Clone, Copy, Default)]
struct DTypeTotal {
    params: u64,
    bytes: u64,
}

#[derive(Default, Clone)]
struct Weights {
    params: u64,
    bytes: u64,
    dtypes: BTreeMap<String, DTypeTotal>,
}

impl Weights {
    fn add(&mut self, dtype: &str, params: u64, bytes: u64) {
        self.params = self.params.saturating_add(params);
        self.bytes = self.bytes.saturating_add(bytes);
        let entry = self.dtypes.entry(dtype.to_owned()).or_default();
        entry.params = entry.params.saturating_add(params);
        entry.bytes = entry.bytes.saturating_add(bytes);
    }

    fn merge(&mut self, other: &Weights) {
        self.params = self.params.saturating_add(other.params);
        self.bytes = self.bytes.saturating_add(other.bytes);
        for (dtype, entry) in &other.dtypes {
            let target = self.dtypes.entry(dtype.clone()).or_default();
            target.params = target.params.saturating_add(entry.params);
            target.bytes = target.bytes.saturating_add(entry.bytes);
        }
    }

    fn cast(&self, target: Option<&str>) -> Weights {
        let mut result = Weights::default();
        for (dtype, entry) in &self.dtypes {
            match (target.and_then(target_bytes), float_bytes(dtype)) {
                (Some(size), Some(_)) => result.add(
                    target.unwrap_or(dtype),
                    entry.params,
                    entry.params.saturating_mul(size),
                ),
                _ => result.add(dtype, entry.params, entry.bytes),
            }
        }
        result
    }
}

fn float_bytes(dtype: &str) -> Option<u64> {
    match dtype {
        "F64" => Some(8),
        "F32" => Some(4),
        "F16" | "BF16" => Some(2),
        _ => None,
    }
}

fn target_bytes(dtype: &str) -> Option<u64> {
    match dtype {
        "F32" => Some(4),
        "F16" | "BF16" => Some(2),
        _ => None,
    }
}

fn header_weights(value: &Value) -> Result<(Weights, usize), String> {
    let object = value.as_object().ok_or("Safetensors 头部不是 JSON 对象")?;
    let mut weights = Weights::default();
    let mut tensors = 0usize;
    for (name, info) in object {
        if name == "__metadata__" {
            continue;
        }
        let dtype = info["dtype"]
            .as_str()
            .ok_or_else(|| format!("张量 {name} 缺少 dtype"))?;
        let shape = info["shape"]
            .as_array()
            .ok_or_else(|| format!("张量 {name} 缺少 shape"))?;
        let offsets = info["data_offsets"]
            .as_array()
            .ok_or_else(|| format!("张量 {name} 缺少 data_offsets"))?;
        let begin = offsets
            .first()
            .and_then(Value::as_u64)
            .ok_or("张量偏移无效")?;
        let end = offsets
            .get(1)
            .and_then(Value::as_u64)
            .ok_or("张量偏移无效")?;
        if end < begin {
            return Err(format!("张量 {name} 的偏移区间无效"));
        }
        let mut params = 1u64;
        for dim in shape {
            let dim = dim
                .as_u64()
                .ok_or_else(|| format!("张量 {name} 的维度无效"))?;
            params = params
                .checked_mul(dim)
                .ok_or_else(|| format!("张量 {name} 的元素数量超出范围"))?;
        }
        weights.add(dtype, params, end - begin);
        tensors += 1;
    }
    if tensors == 0 {
        return Err("Safetensors 头部不包含张量".into());
    }
    Ok((weights, tensors))
}

fn number(value: &Value, keys: &[&str]) -> Option<u64> {
    keys.iter().find_map(|key| {
        let value = value.get(*key)?;
        value.as_u64().or_else(|| {
            value
                .as_f64()
                .filter(|v| *v >= 0.0 && v.fract() == 0.0)
                .map(|v| v as u64)
        })
    })
}

fn text_root(config: &Value) -> &Value {
    config
        .get("text_config")
        .filter(|value| {
            value.get("num_hidden_layers").is_some()
                || value.get("n_layer").is_some()
                || value.get("num_layers").is_some()
        })
        .unwrap_or(config)
}

fn generative(config: &Value, text: &Value) -> bool {
    if config["is_encoder_decoder"].as_bool() == Some(true) {
        return false;
    }
    let mut names = String::new();
    for source in [config, text] {
        if let Some(items) = source["architectures"].as_array() {
            for item in items {
                if let Some(name) = item.as_str() {
                    names.push_str(&name.to_ascii_lowercase());
                    names.push(' ');
                }
            }
        }
    }
    (names.contains("causallm")
        || names.contains("conditionalgeneration")
        || names.contains("forcausal")
        || names.contains("lmhead"))
        && !names.contains("maskedlm")
        && !names.contains("sequenceclassification")
        && !names.contains("featureextraction")
}

struct Shape {
    hidden: u64,
    layers: u64,
    kv_heads: u64,
    head_dim: u64,
    intermediate: u64,
    vocab: u64,
    max_tokens: Option<u64>,
    sliding_window: Option<u64>,
    layer_types: Vec<String>,
    moe: bool,
    active_experts: u64,
    vision: bool,
    mla_rank: Option<u64>,
    rope_dim: u64,
    linear_layers: bool,
}

fn model_shape(text: &Value, config: &Value) -> Result<Shape, String> {
    let hidden = number(text, &["hidden_size", "n_embd", "d_model"])
        .ok_or("config.json 缺少 hidden_size，无法估算")?;
    let layers = number(text, &["num_hidden_layers", "n_layer", "num_layers"])
        .ok_or("config.json 缺少层数，无法估算")?;
    if layers == 0 || hidden == 0 {
        return Err("config.json 的层数或隐藏维度为 0，无法估算".into());
    }
    let heads = number(text, &["num_attention_heads", "n_head"])
        .unwrap_or(1)
        .max(1);
    let kv_heads = number(text, &["num_key_value_heads"])
        .unwrap_or(heads)
        .max(1);
    let head_dim = number(text, &["head_dim"]).unwrap_or_else(|| (hidden / heads).max(1));
    let intermediate = number(text, &["intermediate_size", "ffn_hidden_size", "n_inner"])
        .unwrap_or(hidden.saturating_mul(4));
    let vocab = number(text, &["vocab_size"]).unwrap_or(32000);
    let sliding_window =
        number(text, &["sliding_window", "attention_chunk_size"]).filter(|v| *v > 0);
    let mut layer_types = Vec::new();
    if let Some(items) = text["layer_types"].as_array() {
        for item in items.iter().take(layers as usize) {
            layer_types.push(item.as_str().unwrap_or("full_attention").to_owned());
        }
    }
    let state_model = |value: &Value| {
        let model_type = value["model_type"]
            .as_str()
            .unwrap_or("")
            .to_ascii_lowercase();
        matches!(
            model_type.as_str(),
            "mamba"
                | "mamba2"
                | "rwkv"
                | "rwkv4"
                | "rwkv5"
                | "rwkv6"
                | "rwkv7"
                | "jamba"
                | "zamba"
                | "bamba"
                | "nemotron_h"
                | "falcon_mamba"
                | "minimax"
        ) || value.get("ssm_cfg").is_some()
            || value.get("linear_attn_config").is_some()
            || value.get("hybrid_override_pattern").is_some()
    };
    let linear_layers = layer_types.iter().any(|kind| {
        kind.contains("linear") || kind.contains("mamba") || kind.contains("recurrent")
    }) || state_model(text)
        || state_model(config);
    let experts = number(
        text,
        &["num_experts", "num_local_experts", "n_routed_experts"],
    )
    .unwrap_or(0);
    let active_experts = number(text, &["num_experts_per_tok", "n_group_experts"])
        .unwrap_or(1)
        .max(1);
    Ok(Shape {
        hidden,
        layers,
        kv_heads,
        head_dim,
        intermediate,
        vocab,
        max_tokens: number(
            text,
            &[
                "max_position_embeddings",
                "max_seq_len",
                "n_positions",
                "seq_length",
                "n_ctx",
            ],
        ),
        sliding_window,
        layer_types,
        moe: experts > 1,
        active_experts,
        vision: config.get("vision_config").is_some(),
        mla_rank: number(text, &["kv_lora_rank"]),
        rope_dim: number(text, &["qk_rope_head_dim"]).unwrap_or(0),
        linear_layers,
    })
}

fn kv_cache_bytes(
    shape: &Shape,
    tokens: u64,
    batch: u64,
    dtype_bytes: u64,
) -> Result<(u64, u64, u64), String> {
    let mut full = 0u64;
    let mut sliding = 0u64;
    let mut state = 0u64;
    let mut total: u128 = 0;
    for index in 0..shape.layers {
        let kind = shape
            .layer_types
            .get(index as usize)
            .map(String::as_str)
            .unwrap_or("full_attention");
        if kind.contains("linear") {
            state += 1;
            continue;
        }
        let is_sliding = kind.contains("sliding");
        let per_token = if let Some(rank) = shape.mla_rank {
            rank.saturating_add(shape.rope_dim) * dtype_bytes
        } else {
            2u64.saturating_mul(shape.kv_heads)
                .saturating_mul(shape.head_dim)
                .saturating_mul(dtype_bytes)
        };
        let length = if is_sliding {
            sliding += 1;
            shape
                .sliding_window
                .map(|window| tokens.min(window.max(1)))
                .unwrap_or(tokens)
        } else {
            full += 1;
            tokens
        };
        total = total
            .checked_add(per_token as u128 * length as u128)
            .ok_or("KV 缓存大小超出范围")?;
    }
    let bytes = total
        .checked_mul(batch as u128)
        .and_then(|value| u64::try_from(value).ok())
        .ok_or("KV 缓存大小超出范围")?;
    Ok((bytes, full, sliding + state))
}

fn hardware_context(gpu_gib: f64) -> f64 {
    let points = [
        (16.0, 0.14),
        (24.0, 0.29),
        (48.0, 0.52),
        (80.0, 0.52),
        (140.0, 0.70),
    ];
    if gpu_gib <= points[0].0 {
        return points[0].1;
    }
    for pair in points.windows(2) {
        let (left, low) = pair[0];
        let (right, high) = pair[1];
        if gpu_gib <= right {
            return low + (high - low) * (gpu_gib - left) / (right - left);
        }
    }
    points[points.len() - 1].1
}

fn overhead_bytes(shape: &Shape, tokens: u64, batch: u64, gpu_gib: f64) -> (u64, u64, u64, u64) {
    let hidden = shape.hidden as f64;
    let layers = shape.layers as f64;
    let intermediate = shape.intermediate as f64;
    let vocab = shape.vocab as f64;
    let tokens_f = tokens as f64;
    let hopper = gpu_gib >= 120.0;
    let graph_capacity = if gpu_gib < 20.0 {
        8.0
    } else if gpu_gib < 35.0 {
        48.0
    } else if gpu_gib < 60.0 {
        32.0
    } else {
        256.0
    };
    let bounded = tokens_f.min((batch as f64).max(graph_capacity));
    let fraction = ((tokens_f - 2048.0) / 6144.0).clamp(0.0, 1.0);

    let width = hidden;
    let small = 2048.0 * (6.6 * intermediate + 24.0 * width);
    let workspace = 0.72;
    let large = workspace * GIB + 8192.0 * 13.2 * width;
    let mut activations = if tokens <= 2048 {
        tokens_f / 2048.0 * small
    } else if tokens >= 8192 {
        large + (tokens_f - 8192.0) * 13.2 * width
    } else {
        small + fraction * (large - small)
    };
    activations += 4.0 * vocab * bounded;
    if shape.moe {
        activations += tokens_f * 4.0 * hidden * shape.active_experts as f64;
    }

    let graph_bytes = |base: f64, per_layer: f64, per_width: f64| {
        base + layers * per_layer + per_width * (hidden + intermediate)
    };
    let small_pool = graph_bytes(0.16 * GIB, 5.4 * MIB, 6174.0) * (0.05 + 0.95 * bounded / 256.0);
    let large_pool =
        graph_bytes(0.29 * GIB, 248.8 * hidden, 23908.0) * (0.05 + 0.95 * bounded / 1024.0);
    let mut graphs = small_pool + fraction * (large_pool - small_pool);
    if !hopper {
        graphs -= 0.14 * GIB * bounded / 256.0 * (1.0 - fraction);
    }

    let head_factor = ((shape.head_dim as f64) / 128.0).min(1.0);
    let mut non_torch =
        (0.27 * GIB / 256.0 + fraction * (0.87 * GIB / 1024.0 - 0.27 * GIB / 256.0)) * bounded;
    if !hopper {
        non_torch *= head_factor;
    }
    let context = hardware_context(gpu_gib) * GIB;
    let runtime = non_torch + context;

    (
        activations.max(0.0) as u64,
        graphs.max(0.0) as u64,
        runtime.max(0.0) as u64,
        0,
    )
}

#[derive(Clone, Copy)]
struct Tower {
    hidden: u64,
    intermediate: u64,
    positions: u64,
    gated: bool,
}

struct Encoder {
    vision: Option<Tower>,
    audio: Option<Tower>,
    merge: u64,
}

fn tower_bytes(tower: &Tower, scratch: f64) -> u64 {
    let hidden = tower.hidden as f64;
    let intermediate = tower.intermediate as f64;
    let per_position = 4.0 * hidden + if tower.gated { 3.0 } else { 2.0 } * intermediate;
    (tower.positions as f64 * 2.0 * per_position * scratch).max(0.0) as u64
}

fn encoder_bytes(encoder: Option<&Encoder>, tokens: u64) -> u64 {
    let Some(encoder) = encoder else {
        return 0;
    };
    let vision = encoder
        .vision
        .map(|tower| {
            let cap = tokens.saturating_mul(encoder.merge.max(1).pow(2)).max(1);
            tower_bytes(
                &Tower {
                    positions: tower.positions.min(cap),
                    ..tower
                },
                1.5,
            )
        })
        .unwrap_or(0);
    let audio = encoder
        .audio
        .map(|tower| tower_bytes(&tower, 1.0))
        .unwrap_or(0);
    vision.max(audio)
}

fn activation_gated(value: &Value) -> bool {
    let act = value["hidden_act"]
        .as_str()
        .or_else(|| value["activation_function"].as_str())
        .unwrap_or("")
        .to_lowercase();
    ["silu", "swiglu", "swish", "geglu", "gelu_new"]
        .iter()
        .any(|needle| act.contains(needle))
}

fn anyres_tiles(processor: &Value) -> Option<u64> {
    let raw = processor["vision_aspect_ratio"].as_str()?;
    raw.rsplit('_').next()?.parse::<u64>().ok().map(|n| n + 1)
}

fn vision_positions(vision: &Value, processor: &Value) -> u64 {
    let patch = number(vision, &["patch_size"])
        .or_else(|| number(processor, &["patch_size"]))
        .unwrap_or(14)
        .max(1);
    if let Some(max_pixels) =
        number(processor, &["max_pixels", "max_image_pixels"]).filter(|value| *value > 0)
    {
        return (max_pixels / patch / patch).max(1);
    }
    if let Some(tokens) = number(processor, &["max_soft_tokens"]).filter(|value| *value > 0) {
        let pool = number(processor, &["pooling_kernel_size"])
            .unwrap_or(1)
            .max(1);
        return tokens.saturating_mul(pool).saturating_mul(pool);
    }
    let side = number(vision, &["image_size", "force_image_size"])
        .or_else(|| number(processor, &["image_size", "height"]))
        .unwrap_or(224)
        .max(patch);
    let mut tiles = 1u64;
    if let Some(patches) = number(processor, &["max_dynamic_patch"]).filter(|value| *value > 0) {
        tiles = patches;
        if processor["use_thumbnail"].as_bool().unwrap_or(false) {
            tiles = tiles.saturating_add(1);
        }
    } else if let Some(value) = anyres_tiles(processor) {
        tiles = value;
    } else if let Some(value) = number(processor, &["dynamic_hd"]).filter(|value| *value > 0) {
        tiles = value.saturating_add(1);
    }
    tiles.saturating_mul((side / patch).max(1).pow(2))
}

fn tower_from(value: &Value) -> Option<Tower> {
    let hidden = number(
        value,
        &["hidden_size", "embed_dim", "model_dim", "d_model", "n_embd"],
    )?;
    if hidden == 0 {
        return None;
    }
    let intermediate = number(
        value,
        &["intermediate_size", "ffn_hidden_size", "encoder_ffn_dim"],
    )
    .or_else(|| number(value, &["mlp_ratio"]).map(|ratio| (hidden as f64 * ratio as f64) as u64))
    .unwrap_or(hidden.saturating_mul(4));
    Some(Tower {
        hidden,
        intermediate,
        positions: 0,
        gated: activation_gated(value),
    })
}

fn encoder_config(config: &Value, processor: &Value) -> Option<Encoder> {
    let vision = config.get("vision_config").and_then(|value| {
        let mut tower = tower_from(value)?;
        tower.positions = vision_positions(value, processor);
        Some(tower)
    });
    let audio = config.get("audio_config").and_then(|value| {
        let mut tower = tower_from(value)?;
        tower.positions = number(value, &["max_source_positions"])
            .unwrap_or(1500)
            .max(1);
        Some(tower)
    });
    if vision.is_none() && audio.is_none() {
        return None;
    }
    let merge = config
        .get("vision_config")
        .and_then(|value| number(value, &["spatial_merge_size", "merge_size"]))
        .or_else(|| number(processor, &["merge_size", "spatial_merge_size"]))
        .unwrap_or(1)
        .max(1);
    Some(Encoder {
        vision,
        audio,
        merge,
    })
}

struct Ctx {
    source: String,
    repository: String,
    revision: String,
    batch: u64,
    requested_context: u64,
    weight_dtype: String,
    kv_dtype: String,
    gpu_gib: Option<f64>,
    image_size: Option<u64>,
}

pub async fn estimate_local(request: &Value) -> Result<Value, String> {
    local::estimate(request).await
}

pub async fn estimate(request: &Value) -> Result<Value, String> {
    let source = hubs::source(request)?;
    let repository = field(request, "repository")?;
    let revision = field(request, "revision")?;
    if !safe_path(repository) || repository.split('/').count() != 2 {
        return Err("模型仓库格式为 组织/仓库，仅支持字母、数字、点、短横线和下划线".into());
    }
    if !safe_path(revision) {
        return Err("版本只允许字母、数字、点、短横线、下划线和 40 位提交 SHA".into());
    }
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
    let image_size = match request["imageSize"].as_u64() {
        Some(value) if (64..=4096).contains(&value) => Some(value),
        Some(_) => return Err("图像边长需为 64 到 4096 的整数".into()),
        None => None,
    };
    let requested_files = weight_files(request)?;

    let listing = listing(request).await?;
    let sha = field(&listing, "sha")?.to_owned();
    if !pinned(&sha) {
        return Err("服务未返回可用的固定提交版本".into());
    }
    let files = sibling_files(&listing)?;
    let ctx = Ctx {
        source: source.to_owned(),
        repository: repository.to_owned(),
        revision: sha,
        batch,
        requested_context,
        weight_dtype: weight_dtype.to_owned(),
        kv_dtype: kv_dtype.to_owned(),
        gpu_gib,
        image_size,
    };
    if let Some(names) = requested_files {
        let chosen = resolve_files(&names, &files)?;
        if chosen[0].0.ends_with(".gguf") {
            return estimate_gguf(&ctx, &files, chosen).await;
        }
        if chosen[0].0.ends_with(".onnx") {
            return onnx::estimate(&ctx, &chosen, &files).await;
        }
        return estimate_safetensors(&ctx, &files, Some(chosen)).await;
    }
    if files.iter().any(|(name, _)| name == "model_index.json") {
        return diffusers::estimate(&ctx, &files).await;
    }
    if files
        .iter()
        .any(|(name, size)| name.ends_with(".safetensors") && *size >= 8)
    {
        return estimate_safetensors(&ctx, &files, None).await;
    }
    if files
        .iter()
        .any(|(name, size)| name.ends_with(".gguf") && *size >= 8)
    {
        return estimate_gguf(&ctx, &files, Vec::new()).await;
    }
    if files
        .iter()
        .any(|(name, size)| name.ends_with(".onnx") && *size >= 8)
    {
        let names = onnx::select(&files)?;
        let chosen = resolve_files(&names, &files)?;
        return onnx::estimate(&ctx, &chosen, &files).await;
    }
    Err("仓库中没有 Safetensors、GGUF、ONNX 或 Diffusers 权重".into())
}

fn weight_files(request: &Value) -> Result<Option<Vec<String>>, String> {
    match request.get("weightFiles") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(items)) => {
            let mut names: Vec<String> = Vec::new();
            for item in items {
                let name = item.as_str().ok_or("权重文件必须为字符串数组")?;
                if !safe_path(name)
                    || !(name.ends_with(".safetensors")
                        || name.ends_with(".gguf")
                        || name.ends_with(".onnx"))
                {
                    return Err("权重文件只接受仓库内的 .safetensors、.gguf 或 .onnx 路径".into());
                }
                if !names.iter().any(|existing| existing == name) {
                    names.push(name.to_owned());
                }
            }
            if names.is_empty() {
                return Err("权重文件不能为空".into());
            }
            if names.len() > 64 {
                return Err("权重文件超过 64 个".into());
            }
            Ok(Some(names))
        }
        Some(_) => Err("权重文件必须为字符串数组".into()),
    }
}

fn sibling_files(listing: &Value) -> Result<Vec<(String, u64)>, String> {
    let siblings = listing["siblings"]
        .as_array()
        .ok_or("仓库清单缺少文件列表")?;
    let mut files = Vec::new();
    for item in siblings {
        let Some(name) = item["rfilename"].as_str() else {
            continue;
        };
        let size = item["lfs"]["size"]
            .as_u64()
            .or_else(|| item["size"].as_u64())
            .unwrap_or(0);
        files.push((name.to_owned(), size));
    }
    Ok(files)
}

fn resolve_files(names: &[String], files: &[(String, u64)]) -> Result<Vec<(String, u64)>, String> {
    if names.len() > 64 {
        return Err("权重文件超过 64 个".into());
    }
    let mut chosen: Vec<(String, u64)> = Vec::new();
    for name in names {
        let entry = files
            .iter()
            .find(|(file, _)| file == name)
            .ok_or_else(|| format!("仓库中不存在 {name}"))?;
        if entry.1 < 8 {
            return Err(format!("{name} 文件过小"));
        }
        chosen.push(entry.clone());
    }
    let kind = if chosen[0].0.ends_with(".gguf") {
        "gguf"
    } else if chosen[0].0.ends_with(".onnx") {
        "onnx"
    } else {
        "safetensors"
    };
    if chosen.iter().any(|(name, _)| {
        if kind == "gguf" {
            !name.ends_with(".gguf")
        } else if kind == "onnx" {
            !name.ends_with(".onnx")
        } else {
            !name.ends_with(".safetensors")
        }
    }) {
        return Err("不能混合选择 Safetensors、GGUF 与 ONNX 文件".into());
    }
    Ok(chosen)
}

fn gguf_shard(name: &str) -> Option<(String, u32, u32)> {
    let stem = name.strip_suffix(".gguf")?;
    let mut tail = stem.rsplitn(3, '-');
    let count: u32 = tail.next()?.parse().ok()?;
    if tail.next()? != "of" {
        return None;
    }
    let left = tail.next()?;
    let (prefix, index) = left.rsplit_once('-')?;
    let index: u32 = index.parse().ok()?;
    if count == 0 || index == 0 || index > count {
        return None;
    }
    Some((prefix.to_owned(), index, count))
}

type OwnedShardGroups = BTreeMap<(String, u32), Vec<(u32, (String, u64))>>;

fn select_gguf(files: &[(String, u64)]) -> Result<Vec<(String, u64)>, String> {
    let candidates: Vec<(String, u64)> = files
        .iter()
        .filter(|(name, size)| name.ends_with(".gguf") && *size >= 8)
        .cloned()
        .collect();
    if candidates.is_empty() {
        return Err("仓库中没有 GGUF 权重".into());
    }
    if candidates.len() > 64 {
        return Err("GGUF 文件超过 64 个".into());
    }
    if candidates.len() == 1 {
        return Ok(candidates);
    }
    let mut groups: OwnedShardGroups = BTreeMap::new();
    let mut plain = 0usize;
    for (name, size) in &candidates {
        match gguf_shard(name) {
            Some((prefix, index, count)) => groups
                .entry((prefix, count))
                .or_default()
                .push((index, (name.clone(), *size))),
            None => plain += 1,
        }
    }
    if groups.len() == 1 && plain == 0 {
        let ((_, count), mut parts) = groups.into_iter().next().unwrap();
        parts.sort_by_key(|(index, _)| *index);
        let complete = parts.len() as u32 == count
            && parts
                .iter()
                .enumerate()
                .all(|(position, (index, _))| *index == position as u32 + 1);
        if !complete {
            return Err("GGUF 分片不完整".into());
        }
        return Ok(parts.into_iter().map(|(_, file)| file).collect());
    }
    Err(format!(
        "仓库包含多个 GGUF 量化文件（{} 个），请先在“权重文件”中读取并选择一个",
        candidates.len()
    ))
}

async fn estimate_safetensors(
    ctx: &Ctx,
    files: &[(String, u64)],
    explicit: Option<Vec<(String, u64)>>,
) -> Result<Value, String> {
    let mut warnings: Vec<String> = Vec::new();
    let selected = match explicit {
        Some(chosen) => chosen,
        None => {
            let shards: Vec<(String, u64)> = files
                .iter()
                .filter(|(name, size)| name.ends_with(".safetensors") && *size >= 8)
                .cloned()
                .collect();
            if shards.is_empty() {
                return Err("仓库中没有 Safetensors 权重".into());
            }
            if shards.len() > 64 {
                return Err("Safetensors 分片超过 64 个，无法在合理时间内只读取头部".into());
            }
            let mut selected = shards.clone();
            if let Some((index_file, _)) = files
                .iter()
                .find(|(name, _)| name.ends_with(".safetensors.index.json"))
            {
                match fetch_json(&ctx.source, &ctx.repository, &ctx.revision, index_file).await {
                    Ok(index) => {
                        let listed: HashSet<&str> = index["weight_map"]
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
                warnings.push("仓库包含多个 Safetensors 文件且没有索引，已合并统计。".into());
            }
            selected
        }
    };

    let config_value =
        fetch_json(&ctx.source, &ctx.repository, &ctx.revision, "config.json").await?;
    let text = text_root(&config_value);
    let shape = model_shape(text, &config_value)?;
    let is_generative = generative(&config_value, text);
    if !is_generative {
        warnings.push(
            "未识别为生成式模型，KV 缓存按 0 计；嵌入与分类模型只统计权重与运行时开销。".into(),
        );
    }
    let encoder = if shape.vision || config_value.get("audio_config").is_some() {
        let processor = fetch_json(
            &ctx.source,
            &ctx.repository,
            &ctx.revision,
            "preprocessor_config.json",
        )
        .await
        .unwrap_or(Value::Null);
        encoder_config(&config_value, &processor)
    } else {
        None
    };
    if shape.vision && encoder.is_none() {
        warnings.push("仓库包含视觉塔，但未能识别图像尺寸；编码器运行时开销未计入。".into());
    }
    if shape.linear_layers {
        warnings.push("含线性注意力/状态空间层：其状态缓存未计入，估算结果可能偏低。".into());
    }
    if shape.mla_rank.is_some() {
        warnings.push("检测到 MLA 缓存（kv_lora_rank），按单潜向量估算。".into());
    }

    let client = client(false)?;
    let mut weights = Weights::default();
    let mut tensor_count = 0usize;
    for (name, size) in &selected {
        let url = hubs::download_url(&ctx.source, &ctx.repository, &ctx.revision, name)?;
        let first = read_range(&client, &url, 0, 7, name).await?;
        let length = u64::from_le_bytes(
            first[..8]
                .try_into()
                .map_err(|_| "Safetensors 头部长度无效")?,
        );
        if length == 0 || length > 24 * 1024 * 1024 || 8 + length > *size {
            return Err(format!("{name} 的头部长度无效或超过 24 MiB 限制"));
        }
        let header = read_range(&client, &url, 8, 8 + length - 1, name).await?;
        let value: Value = serde_json::from_slice(&header)
            .map_err(|error| format!("{name} 的头部不是有效 JSON：{error}"))?;
        let (part, count) = header_weights(&value)?;
        weights.params = weights.params.saturating_add(part.params);
        weights.bytes = weights.bytes.saturating_add(part.bytes);
        for (dtype, entry) in part.dtypes {
            let target = weights.dtypes.entry(dtype).or_default();
            target.params = target.params.saturating_add(entry.params);
            target.bytes = target.bytes.saturating_add(entry.bytes);
        }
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
        source: ctx.source.clone(),
        repository: ctx.repository.clone(),
        revision: ctx.revision.clone(),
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
        weight_dtype: ctx.weight_dtype.clone(),
        kv_dtype: ctx.kv_dtype.clone(),
        requested_context: ctx.requested_context,
        batch: ctx.batch,
        gpu_gib: ctx.gpu_gib,
        encoder,
        warnings,
        notes: vec![
            "权重按 Safetensors 头部统计；权重精度转换只在浮点张量上生效。".into(),
            "KV 缓存按层类型、上下文与批大小计算，未计分页与对齐填充。".into(),
            "运行时开销按单卡 vLLM 经验模型估算，实际取决于引擎、内核与并行策略。".into(),
        ],
    })
}

struct Assembly {
    source: String,
    repository: String,
    revision: String,
    format: &'static str,
    model_type: String,
    architecture: String,
    quantization: Option<String>,
    weights: Weights,
    tensors: usize,
    shape: Shape,
    generative: bool,
    auto_kv: String,
    weight_dtype: String,
    kv_dtype: String,
    requested_context: u64,
    batch: u64,
    gpu_gib: Option<f64>,
    encoder: Option<Encoder>,
    warnings: Vec<String>,
    notes: Vec<String>,
}

fn assemble(assembly: Assembly) -> Result<Value, String> {
    let Assembly {
        source,
        repository,
        revision,
        format,
        model_type,
        architecture,
        quantization,
        weights,
        tensors,
        shape,
        generative,
        auto_kv,
        weight_dtype,
        kv_dtype,
        requested_context,
        batch,
        gpu_gib,
        encoder,
        mut warnings,
        notes,
    } = assembly;

    let kv_label = match kv_dtype.as_str() {
        "fp8" => "FP8",
        "fp16" => "F16",
        "bf16" => "BF16",
        "fp32" => "F32",
        _ => auto_kv.as_str(),
    };
    let kv_bytes_per = match kv_label {
        "F32" => 4,
        "F16" | "BF16" => 2,
        "FP8" => 1,
        _ => 2,
    };
    let cast_target = match weight_dtype.as_str() {
        "bf16" => Some("BF16"),
        "fp16" => Some("F16"),
        "fp32" => Some("F32"),
        _ => None,
    };
    let casted = weights.cast(cast_target);
    let max_tokens = shape.max_tokens.filter(|value| *value >= 32);
    if max_tokens.is_none() && requested_context == 0 {
        return Err("模型未声明上下文长度，请填写上下文长度".into());
    }
    let tokens = if requested_context > 0 {
        requested_context
    } else {
        max_tokens.unwrap_or(0)
    };
    if tokens < 32 {
        return Err("上下文长度至少为 32".into());
    }
    let tokens = match max_tokens {
        Some(max) if tokens > max => {
            warnings.push(format!("上下文超过模型声明上限，已按 {max} 计算。"));
            max
        }
        _ => tokens,
    };

    let (kv_bytes, full_layers, other_layers) = if generative {
        kv_cache_bytes(&shape, tokens, batch, kv_bytes_per)?
    } else {
        (0, 0, 0)
    };
    let (activations, graphs, runtime, _) =
        overhead_bytes(&shape, tokens, batch, gpu_gib.unwrap_or(80.0));
    let encoder_peak = encoder_bytes(encoder.as_ref(), tokens);
    let overhead = activations
        .saturating_add(graphs)
        .saturating_add(runtime)
        .saturating_add(encoder_peak);
    let total = casted
        .bytes
        .saturating_add(kv_bytes)
        .saturating_add(overhead);
    let recommended = ((total as f64) / UTILIZATION).ceil() as u64;
    let usable = gpu_gib.map(|value| (value * GIB * UTILIZATION) as u64);
    let fits = usable.map(|usable| total <= usable);
    if let Some(fits) = fits {
        if !fits {
            warnings.push("估算总量超过所选显存的 90% 可用额度。".into());
        }
    }

    let mut dtypes: Vec<Value> = casted
        .dtypes
        .iter()
        .map(|(dtype, entry)| {
            json!({"dtype": dtype, "bytes": entry.bytes, "parameters": entry.params})
        })
        .collect();
    dtypes.sort_by(|left, right| right["bytes"].as_u64().cmp(&left["bytes"].as_u64()));

    Ok(json!({
        "source": source,
        "repository": repository,
        "revision": revision,
        "format": format,
        "modelType": model_type,
        "architecture": architecture,
        "quantization": quantization,
        "generative": generative,
        "parameters": weights.params,
        "tensors": tensors,
        "contextLength": tokens,
        "batchSize": batch,
        "weightDtype": weight_dtype,
        "weights": {"bytes": casted.bytes, "parameters": casted.params, "dtypes": dtypes},
        "kvCache": {
            "bytes": kv_bytes,
            "dtype": kv_label,
            "tokens": tokens,
            "batchSize": batch,
            "fullLayers": full_layers,
            "otherLayers": other_layers,
        },
        "overhead": {
            "bytes": overhead,
            "activations": activations,
            "graphs": graphs,
            "runtime": runtime,
            "encoder": encoder_peak,
        },
        "total": total,
        "recommendedGpuMemory": recommended,
        "utilization": UTILIZATION,
        "gpuMemoryBytes": gpu_gib.map(|value| (value * GIB) as u64),
        "usableGpuMemoryBytes": usable,
        "fits": fits,
        "warnings": warnings,
        "notes": notes,
    }))
}

async fn estimate_gguf(
    ctx: &Ctx,
    files: &[(String, u64)],
    explicit: Vec<(String, u64)>,
) -> Result<Value, String> {
    if ctx.weight_dtype != "auto" {
        return Err("GGUF 量化权重不支持精度转换，请将权重精度设为自动".into());
    }
    let chosen = if explicit.is_empty() {
        select_gguf(files)?
    } else {
        explicit
    };
    if chosen.len() > 64 {
        return Err("GGUF 文件超过 64 个".into());
    }
    let client = client(false)?;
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
            "仓库包含 mmproj 视觉投影文件；其权重与运行时开销未计入，多模态输入会更高。".into(),
        );
    }
    for (name, size) in &chosen {
        let url = hubs::download_url(&ctx.source, &ctx.repository, &ctx.revision, name)?;
        let header = read_gguf_header(&client, &url, *size, name).await?;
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
    let shape = shape.ok_or("GGUF 仓库没有可读取的权重")?;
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
        source: ctx.source.clone(),
        repository: ctx.repository.clone(),
        revision: ctx.revision.clone(),
        format: "gguf",
        model_type,
        architecture,
        quantization: Some(quantization),
        weights,
        tensors: tensor_count,
        shape,
        generative,
        auto_kv: "F16".into(),
        weight_dtype: ctx.weight_dtype.clone(),
        kv_dtype: ctx.kv_dtype.clone(),
        requested_context: ctx.requested_context,
        batch: ctx.batch,
        gpu_gib: ctx.gpu_gib,
        encoder: None,
        warnings,
        notes: vec![
            "权重按 GGUF 张量偏移与文件大小统计，未读取权重数据。".into(),
            "KV 缓存按 GGUF 元数据的层数、KV 头数与上下文计算。".into(),
            "运行时开销按单卡 vLLM 经验模型估算，llama.cpp 的实际预留不同。".into(),
        ],
    })
}

async fn read_gguf_header(
    client: &reqwest::Client,
    url: &reqwest::Url,
    size: u64,
    label: &str,
) -> Result<gguf::Header, String> {
    let mut limit = 1u64 << 20;
    loop {
        let end = (limit - 1).min(size.saturating_sub(1));
        let bytes = read_range(client, url, 0, end, label).await?;
        match gguf::parse(&bytes) {
            Ok(header) => return Ok(header),
            Err(gguf::ParseError::Truncated) if end + 1 < size => {
                if limit >= 24 * 1024 * 1024 {
                    return Err(format!("{label}：GGUF 头部超过 24 MiB 限制"));
                }
                limit = (limit * 4).min(24 * 1024 * 1024);
            }
            Err(gguf::ParseError::Truncated) => {
                return Err(format!("{label}：GGUF 头部不完整"));
            }
            Err(gguf::ParseError::Invalid(error)) => {
                return Err(format!("{label}：GGUF 头部无效（{error}）"));
            }
        }
    }
}

fn align(value: u64, alignment: u64) -> u64 {
    if alignment <= 1 {
        return value;
    }
    value.div_ceil(alignment) * alignment
}

fn gguf_value<'a>(header: &'a gguf::Header, key: &str) -> Option<&'a gguf::Value> {
    header
        .metadata
        .iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value)
}

fn gguf_uint(header: &gguf::Header, key: &str) -> Option<u64> {
    match gguf_value(header, key)? {
        gguf::Value::U64(value) => Some(*value),
        gguf::Value::I64(value) if *value >= 0 => Some(*value as u64),
        _ => None,
    }
}

fn gguf_uint_array(header: &gguf::Header, key: &str) -> Option<Vec<u64>> {
    match gguf_value(header, key)? {
        gguf::Value::UInts(values) => Some(values.clone()),
        gguf::Value::Ints(values) => Some(
            values
                .iter()
                .filter(|value| **value >= 0)
                .map(|value| *value as u64)
                .collect(),
        ),
        gguf::Value::U64(value) => Some(vec![*value]),
        _ => None,
    }
}

fn gguf_string(header: &gguf::Header, key: &str) -> Option<String> {
    match gguf_value(header, key)? {
        gguf::Value::Str(value) => Some(value.clone()),
        _ => None,
    }
}

fn gguf_alignment(header: &gguf::Header) -> u64 {
    gguf_uint(header, "general.alignment")
        .filter(|value| *value > 0 && value.is_power_of_two())
        .unwrap_or(32)
}

fn gguf_file_type(kind: u64) -> &'static str {
    match kind {
        0 => "F32",
        1 => "F16",
        2 => "Q4_0",
        3 => "Q4_1",
        7 => "Q8_0",
        8 => "Q5_0",
        9 => "Q5_1",
        10 => "Q2_K",
        11 => "Q3_K_S",
        12 => "Q3_K_M",
        13 => "Q3_K_L",
        14 => "Q4_K_S",
        15 => "Q4_K_M",
        16 => "Q5_K_S",
        17 => "Q5_K_M",
        18 => "Q6_K",
        19 => "IQ2_XXS",
        20 => "IQ2_XS",
        21 => "IQ3_XXS",
        22 => "IQ1_S",
        23 => "IQ4_NL",
        24 => "IQ3_S",
        25 => "IQ3_M",
        26 => "IQ2_S",
        27 => "IQ2_M",
        28 => "IQ4_XS",
        29 => "IQ1_M",
        30 => "BF16",
        _ => "GGUF",
    }
}

fn gguf_generative(arch: &str) -> bool {
    !matches!(
        arch,
        "bert" | "nomic-bert" | "jina-bert-v2" | "clip" | "vit" | "siglip" | "whisper" | "wav2vec2"
    )
}

fn gguf_shape(header: &gguf::Header) -> Result<(Shape, Vec<String>), String> {
    let arch =
        gguf_string(header, "general.architecture").ok_or("GGUF 缺少 general.architecture")?;
    let key = |suffix: &str| format!("{arch}.{suffix}");
    let hidden = gguf_uint(header, &key("embedding_length")).ok_or("GGUF 缺少 embedding_length")?;
    let layers = gguf_uint(header, &key("block_count")).ok_or("GGUF 缺少 block_count")?;
    if hidden == 0 || layers == 0 {
        return Err("GGUF 的层数或隐藏维度为 0".into());
    }
    let heads = gguf_uint(header, &key("attention.head_count"))
        .unwrap_or(1)
        .max(1);
    let mut warnings = Vec::new();
    let kv_heads = match gguf_uint(header, &key("attention.head_count_kv")) {
        Some(value) => value.max(1),
        None => match gguf_uint_array(header, &key("attention.head_count_kv")) {
            Some(values) if !values.is_empty() => {
                warnings.push("GGUF 按最大 KV 头数估算，逐层头数不同时偏高。".into());
                values.iter().copied().max().unwrap_or(heads).max(1)
            }
            _ => heads,
        },
    };
    let key_length =
        gguf_uint(header, &key("attention.key_length")).unwrap_or_else(|| (hidden / heads).max(1));
    let value_length = gguf_uint(header, &key("attention.value_length")).unwrap_or(key_length);
    let head_dim = (key_length + value_length).div_ceil(2).max(1);
    let intermediate =
        gguf_uint(header, &key("feed_forward_length")).unwrap_or(hidden.saturating_mul(4));
    let vocab = gguf_uint(header, &key("vocab_size"))
        .or_else(|| match gguf_value(header, "tokenizer.ggml.tokens") {
            Some(gguf::Value::Skipped(_, count)) => Some(*count),
            _ => None,
        })
        .unwrap_or(32000);
    let experts = gguf_uint(header, &key("expert_count")).unwrap_or(0);
    let active_experts = gguf_uint(header, &key("expert_used_count"))
        .unwrap_or(1)
        .max(1);
    let linear_layers = arch.contains("mamba") || arch.contains("rwkv");
    if linear_layers {
        warnings.push("含线性注意力/状态空间层：其状态缓存未计入，估算结果可能偏低。".into());
    }
    if arch.contains("deepseek") {
        warnings.push("GGUF 未提供 MLA 压缩维度，按标准 GQA 估算，可能偏高。".into());
    }
    Ok((
        Shape {
            hidden,
            layers,
            kv_heads,
            head_dim,
            intermediate,
            vocab,
            max_tokens: gguf_uint(header, &key("context_length")),
            sliding_window: gguf_uint(header, &key("attention.sliding_window"))
                .filter(|value| *value > 0),
            layer_types: Vec::new(),
            moe: experts > 1,
            active_experts,
            vision: false,
            mla_rank: None,
            rope_dim: 0,
            linear_layers,
        },
        warnings,
    ))
}

fn ggml_label(kind: u32) -> &'static str {
    match kind {
        0 => "F32",
        1 => "F16",
        2 => "Q4_0",
        3 => "Q4_1",
        6 => "Q5_0",
        7 => "Q5_1",
        8 => "Q8_0",
        9 => "Q8_1",
        10 => "Q2_K",
        11 => "Q3_K",
        12 => "Q4_K",
        13 => "Q5_K",
        14 => "Q6_K",
        15 => "Q8_K",
        16 => "IQ2_XXS",
        17 => "IQ2_XS",
        18 => "IQ3_XXS",
        19 => "IQ1_S",
        20 => "IQ4_NL",
        21 => "IQ3_S",
        22 => "IQ2_S",
        23 => "IQ4_XS",
        24 => "I8",
        25 => "I16",
        26 => "I32",
        27 => "I64",
        28 => "F64",
        29 => "IQ1_M",
        30 => "BF16",
        34 => "TQ1_0",
        35 => "TQ2_0",
        _ => "GGML",
    }
}

pub async fn list_files(request: &Value) -> Result<Value, String> {
    let source = hubs::source(request)?;
    let repository = field(request, "repository")?;
    let revision = field(request, "revision")?;
    if !safe_path(repository) || repository.split('/').count() != 2 {
        return Err("模型仓库格式为 组织/仓库".into());
    }
    if !safe_path(revision) {
        return Err("版本格式无效".into());
    }
    let listing = listing(request).await?;
    let sha = field(&listing, "sha")?.to_owned();
    if !pinned(&sha) {
        return Err("服务未返回可用的固定提交版本".into());
    }
    let entries = sibling_files(&listing)?;
    let mut groups: Vec<Value> = Vec::new();
    let safetensors: Vec<(String, u64)> = entries
        .iter()
        .filter(|(name, size)| name.ends_with(".safetensors") && *size >= 8)
        .cloned()
        .collect();
    if !safetensors.is_empty() {
        let mut shards = safetensors;
        if let Some((index_file, _)) = entries
            .iter()
            .find(|(name, _)| name.ends_with(".safetensors.index.json"))
        {
            if let Ok(index) = fetch_json(source, repository, &sha, index_file).await {
                let listed: HashSet<&str> = index["weight_map"]
                    .as_object()
                    .map(|map| map.values().filter_map(Value::as_str).collect())
                    .unwrap_or_default();
                let filtered: Vec<(String, u64)> = shards
                    .iter()
                    .filter(|(name, _)| listed.contains(name.as_str()))
                    .cloned()
                    .collect();
                if !filtered.is_empty() {
                    shards = filtered;
                }
            }
        }
        let names: Vec<&str> = shards.iter().map(|(name, _)| name.as_str()).collect();
        let bytes: u64 = shards.iter().map(|(_, size)| *size).sum();
        let label = if shards.len() > 1 {
            format!("Safetensors · {} 分片", shards.len())
        } else {
            "Safetensors".to_string()
        };
        groups.push(json!({
            "id": names[0],
            "label": label,
            "format": "safetensors",
            "bytes": bytes,
            "shards": names,
        }));
    }
    for group in gguf_groups(&entries) {
        groups.push(group);
    }
    for group in onnx::groups(&entries) {
        let id = group
            .files
            .first()
            .cloned()
            .unwrap_or_else(|| group.label.clone());
        groups.push(json!({
            "id": id,
            "label": group.label,
            "format": "onnx",
            "bytes": group.bytes,
            "shards": group.files,
        }));
    }
    Ok(json!({"files": groups, "defaultId": Value::Null}))
}

type ShardGroups<'a> = BTreeMap<(String, u32), Vec<(u32, &'a (String, u64))>>;

fn gguf_groups(files: &[(String, u64)]) -> Vec<Value> {
    let candidates: Vec<&(String, u64)> = files
        .iter()
        .filter(|(name, size)| name.ends_with(".gguf") && *size >= 8)
        .collect();
    let mut grouped: ShardGroups<'_> = BTreeMap::new();
    let mut singles: Vec<&(String, u64)> = Vec::new();
    for entry in candidates {
        match gguf_shard(&entry.0) {
            Some((prefix, index, count)) => grouped
                .entry((prefix, count))
                .or_default()
                .push((index, entry)),
            None => singles.push(entry),
        }
    }
    let mut groups: Vec<Value> = Vec::new();
    for ((prefix, count), mut parts) in grouped {
        parts.sort_by_key(|(index, _)| *index);
        if parts.len() as u32 != count {
            continue;
        }
        let names: Vec<String> = parts.iter().map(|(_, (name, _))| name.clone()).collect();
        let bytes: u64 = parts.iter().map(|(_, (_, size))| *size).sum();
        groups.push(json!({
            "id": names[0],
            "label": format!("{prefix} · {count} 分片"),
            "format": "gguf",
            "bytes": bytes,
            "shards": names,
        }));
    }
    for (name, size) in singles {
        let label = name.strip_suffix(".gguf").unwrap_or(name).to_owned();
        groups.push(json!({
            "id": name,
            "label": label,
            "format": "gguf",
            "bytes": size,
            "shards": [name],
        }));
    }
    groups.sort_by_key(|group| group["bytes"].as_u64().unwrap_or(0));
    groups
}

async fn read_range(
    client: &reqwest::Client,
    url: &reqwest::Url,
    start: u64,
    end: u64,
    label: &str,
) -> Result<Vec<u8>, String> {
    let response = client
        .get(url.clone())
        .header(reqwest::header::RANGE, format!("bytes={start}-{end}"))
        .send()
        .await
        .map_err(|error| format!("{label}：读取元数据失败（{error}）"))?;
    if response.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        return Err(format!(
            "{label}：服务未返回分段内容（HTTP {}），无法只读取模型元数据",
            response.status()
        ));
    }
    let bytes = bounded_bytes(response).await?;
    if bytes.len() as u64 != end - start + 1 {
        return Err(format!("{label}：分段内容长度与请求不一致"));
    }
    Ok(bytes)
}

async fn fetch_json(
    source: &str,
    repository: &str,
    revision: &str,
    file: &str,
) -> Result<Value, String> {
    let url = hubs::download_url(source, repository, revision, file)?;
    let response = client(false)?
        .get(url)
        .send()
        .await
        .map_err(|error| format!("读取 {file} 失败：{error}"))?;
    bounded_json(response)
        .await
        .map_err(|error| format!("读取 {file} 失败：{error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header() -> Value {
        json!({
            "__metadata__": {"format": "pt"},
            "model.embed_tokens.weight": {"dtype": "BF16", "shape": [100, 8], "data_offsets": [0, 1600]},
            "model.layers.0.self_attn.q_proj.weight": {"dtype": "F32", "shape": [8, 8], "data_offsets": [1600, 1856]},
            "model.norm.weight": {"dtype": "F32", "shape": [8], "data_offsets": [1856, 1888]}
        })
    }

    #[test]
    fn header_totals_follow_data_offsets() {
        let (weights, tensors) = header_weights(&header()).unwrap();
        assert_eq!(tensors, 3);
        assert_eq!(weights.params, 800 + 64 + 8);
        assert_eq!(weights.bytes, 1600 + 256 + 32);
        assert_eq!(weights.dtypes["BF16"].params, 800);
        assert_eq!(weights.dtypes["F32"].bytes, 288);
    }

    #[test]
    fn casting_changes_float_tensors_only() {
        let (weights, _) = header_weights(&header()).unwrap();
        let casted = weights.cast(Some("BF16"));
        assert_eq!(casted.dtypes["BF16"].bytes, 800 * 2 + 72 * 2);
        assert_eq!(casted.params, weights.params);
        let (weights, _) = header_weights(&json!({
            "ids": {"dtype": "I64", "shape": [4], "data_offsets": [0, 32]},
            "w": {"dtype": "F16", "shape": [4], "data_offsets": [32, 40]}
        }))
        .unwrap();
        let casted = weights.cast(Some("F32"));
        assert_eq!(casted.dtypes["I64"].bytes, 32);
        assert_eq!(casted.dtypes["F32"].bytes, 16);
    }

    #[test]
    fn rejects_invalid_offsets_and_shapes() {
        assert!(header_weights(
            &json!({"x": {"dtype": "F16", "shape": [2], "data_offsets": [10, 5]}})
        )
        .is_err());
        assert!(header_weights(
            &json!({"x": {"dtype": "F16", "shape": [], "data_offsets": [0, 4]}})
        )
        .is_ok());
        assert!(header_weights(&json!({"x": {"dtype": "F16"}})).is_err());
    }

    fn shape() -> Shape {
        Shape {
            hidden: 4096,
            layers: 32,
            kv_heads: 8,
            head_dim: 128,
            intermediate: 14336,
            vocab: 152064,
            max_tokens: Some(32768),
            sliding_window: None,
            layer_types: vec!["full_attention".into(); 32],
            moe: false,
            active_experts: 1,
            vision: false,
            mla_rank: None,
            rope_dim: 0,
            linear_layers: false,
        }
    }

    #[test]
    fn kv_cache_counts_every_layer_and_batch() {
        let (bytes, full, other) = kv_cache_bytes(&shape(), 8192, 2, 2).unwrap();
        assert_eq!(bytes, 32 * 2 * 8 * 128 * 2 * 8192 * 2);
        assert_eq!((full, other), (32, 0));
    }

    #[test]
    fn sliding_layers_cap_at_window() {
        let mut value = shape();
        value.layers = 8;
        value.layer_types = vec!["sliding_attention".into(); 8];
        value.sliding_window = Some(4096);
        let (bytes, _, other) = kv_cache_bytes(&value, 32768, 1, 2).unwrap();
        assert_eq!(bytes, 8 * 2 * 8 * 128 * 2 * 4096);
        assert_eq!(other, 8);
    }

    #[test]
    fn overhead_grows_with_context_and_gpu_memory() {
        let small = overhead_bytes(&shape(), 2048, 1, 24.0);
        let large = overhead_bytes(&shape(), 32768, 1, 80.0);
        assert!(large.0 > small.0);
        assert!(small.1 > 0);
        assert!(small.2 > 0);
    }

    #[test]
    fn encoder_overhead_uses_tower_scratch_and_cap() {
        let tower = Tower {
            hidden: 1280,
            intermediate: 5120,
            positions: 65536,
            gated: true,
        };
        let encoder = Encoder {
            vision: Some(tower),
            audio: None,
            merge: 2,
        };
        let expected = (65536f64 * 2.0 * (4.0 * 1280.0 + 3.0 * 5120.0) * 1.5) as u64;
        assert_eq!(encoder_bytes(Some(&encoder), 32768), expected);
        let capped = (4096f64 * 2.0 * (4.0 * 1280.0 + 3.0 * 5120.0) * 1.5) as u64;
        assert_eq!(encoder_bytes(Some(&encoder), 1024), capped);

        let dense = Encoder {
            vision: Some(Tower {
                gated: false,
                ..tower
            }),
            audio: None,
            merge: 1,
        };
        assert!(encoder_bytes(Some(&dense), 32768) < encoder_bytes(Some(&encoder), 32768));
        assert_eq!(encoder_bytes(None, 32768), 0);
    }

    #[test]
    fn encoder_config_reads_vision_processor() {
        let config = json!({
            "vision_config": {
                "hidden_size": 1280,
                "intermediate_size": 5120,
                "patch_size": 14,
                "spatial_merge_size": 2,
                "hidden_act": "silu"
            }
        });
        let processor = json!({
            "max_pixels": 12_845_056,
            "patch_size": 14,
            "merge_size": 2
        });
        let encoder = encoder_config(&config, &processor).unwrap();
        let vision = encoder.vision.unwrap();
        assert_eq!(vision.positions, 65_536);
        assert!(vision.gated);
        assert_eq!(encoder.merge, 2);
        assert!(encoder.audio.is_none());
        assert!(encoder_config(&json!({}), &json!({})).is_none());
    }

    #[test]
    fn nested_text_config_and_architecture_detection() {
        let config = json!({
            "architectures": ["Qwen2ForCausalLM"],
            "text_config": {"hidden_size": 512, "num_hidden_layers": 4, "num_attention_heads": 4,
                            "vocab_size": 1000, "max_position_embeddings": 4096}
        });
        let text = text_root(&config);
        let shape = model_shape(text, &config).unwrap();
        assert_eq!(shape.hidden, 512);
        assert_eq!(shape.kv_heads, 4);
        assert_eq!(shape.head_dim, 128);
        assert!(generative(&config, text));
        assert!(!generative(
            &json!({"architectures": ["BertModel"]}),
            &json!({})
        ));
        assert!(!generative(
            &json!({"architectures": ["WhisperForConditionalGeneration"], "is_encoder_decoder": true}),
            &json!({})
        ));
        let mamba = json!({
            "model_type": "mamba",
            "architectures": ["MambaForCausalLM"],
            "hidden_size": 512,
            "num_hidden_layers": 4,
            "vocab_size": 1000,
            "max_position_embeddings": 4096
        });
        assert!(model_shape(&mamba, &mamba).unwrap().linear_layers);
    }

    #[tokio::test]
    #[ignore = "requires the app's configured proxy or direct Hugging Face access"]
    async fn live_hf_estimate_reads_headers_only() {
        let result = estimate(&json!({
            "action": "memory-estimate",
            "source": "huggingface",
            "repository": "Qwen/Qwen2.5-0.5B-Instruct",
            "revision": "main",
            "contextLength": 4096,
            "batchSize": 1
        }))
        .await
        .unwrap();
        let parameters = result["parameters"].as_u64().unwrap();
        let total = result["total"].as_u64().unwrap();
        assert!(
            (450_000_000..600_000_000).contains(&parameters),
            "{parameters}"
        );
        assert!((1_500_000_000..4_000_000_000).contains(&total), "{total}");
        assert_eq!(result["format"], "safetensors");
    }

    #[test]
    fn gguf_auto_selection_groups_shards_and_rejects_multiple_quants() {
        let sharded = vec![
            ("q4_k_m-00001-of-00002.gguf".to_string(), 100),
            ("q4_k_m-00002-of-00002.gguf".to_string(), 100),
        ];
        let chosen = select_gguf(&sharded).unwrap();
        assert_eq!(chosen.len(), 2);
        assert!(chosen[0].0.ends_with("-00001-of-00002.gguf"));

        let multiple = vec![
            ("q4_k_m.gguf".to_string(), 100),
            ("q8_0.gguf".to_string(), 200),
        ];
        assert!(select_gguf(&multiple).is_err());

        let single = vec![("q4_k_m.gguf".to_string(), 100)];
        assert_eq!(select_gguf(&single).unwrap().len(), 1);

        let incomplete = vec![
            ("q4_k_m-00001-of-00003.gguf".to_string(), 100),
            ("q4_k_m-00002-of-00003.gguf".to_string(), 100),
        ];
        assert!(select_gguf(&incomplete).is_err());
    }

    #[test]
    fn gguf_shape_reads_metadata_and_flags_layer_arrays() {
        let header = gguf::Header {
            version: 3,
            tensors: Vec::new(),
            metadata: vec![
                (
                    "general.architecture".into(),
                    gguf::Value::Str("qwen2".into()),
                ),
                ("qwen2.block_count".into(), gguf::Value::U64(24)),
                ("qwen2.embedding_length".into(), gguf::Value::U64(896)),
                ("qwen2.attention.head_count".into(), gguf::Value::U64(14)),
                ("qwen2.attention.head_count_kv".into(), gguf::Value::U64(2)),
                ("qwen2.attention.key_length".into(), gguf::Value::U64(64)),
                ("qwen2.attention.value_length".into(), gguf::Value::U64(64)),
                ("qwen2.feed_forward_length".into(), gguf::Value::U64(4864)),
                ("qwen2.vocab_size".into(), gguf::Value::U64(151936)),
                ("qwen2.context_length".into(), gguf::Value::U64(32768)),
            ],
            consumed: 0,
        };
        let (shape, warnings) = gguf_shape(&header).unwrap();
        assert_eq!(shape.layers, 24);
        assert_eq!(shape.kv_heads, 2);
        assert_eq!(shape.head_dim, 64);
        assert_eq!(shape.max_tokens, Some(32768));
        assert!(!shape.moe);
        assert!(warnings.is_empty());

        let mut no_vocab = header.clone();
        no_vocab
            .metadata
            .retain(|(key, _)| key != "qwen2.vocab_size");
        no_vocab.metadata.push((
            "tokenizer.ggml.tokens".into(),
            gguf::Value::Skipped(8, 151936),
        ));
        let (shape, _) = gguf_shape(&no_vocab).unwrap();
        assert_eq!(shape.vocab, 151936);
        assert_eq!(gguf_file_type(15), "Q4_K_M");
        assert_eq!(gguf_file_type(30), "BF16");

        let mut per_layer = header;
        per_layer
            .metadata
            .retain(|(key, _)| key != "qwen2.attention.head_count_kv");
        per_layer.metadata.push((
            "qwen2.attention.head_count_kv".into(),
            gguf::Value::UInts(vec![2, 1, 2, 1]),
        ));
        let (shape, warnings) = gguf_shape(&per_layer).unwrap();
        assert_eq!(shape.kv_heads, 2);
        assert_eq!(warnings.len(), 1);
    }

    #[test]
    fn gguf_file_groups_split_quantizations() {
        let files = vec![
            ("model-q4_k_m.gguf".to_string(), 400),
            ("model-q8_0-00001-of-00002.gguf".to_string(), 200),
            ("model-q8_0-00002-of-00002.gguf".to_string(), 300),
        ];
        let groups = gguf_groups(&files);
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0]["bytes"], 400);
        assert_eq!(groups[1]["bytes"], 500);
        assert_eq!(groups[1]["shards"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn weight_file_payloads_are_validated() {
        let files = vec![
            ("a.gguf".to_string(), 10),
            ("b.safetensors".to_string(), 10),
        ];
        assert!(weight_files(&json!({"weightFiles": []})).is_err());
        assert!(weight_files(&json!({"weightFiles": "a.gguf"})).is_err());
        assert!(weight_files(&json!({"weightFiles": ["../a.gguf"]})).is_err());
        let ok = weight_files(&json!({"weightFiles": ["a.gguf"]}))
            .unwrap()
            .unwrap();
        assert_eq!(ok, vec!["a.gguf".to_string()]);
        assert!(resolve_files(&["a.gguf".into(), "b.safetensors".into()], &files).is_err());
        assert!(resolve_files(&["missing.gguf".into()], &files).is_err());
    }

    #[test]
    fn invalid_requests_are_rejected_before_network() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        for request in [
            json!({"action":"memory-estimate","repository":"no-slash","revision":"main"}),
            json!({"action":"memory-estimate","repository":"a/b","revision":"../main"}),
            json!({"action":"memory-estimate","repository":"a/b","revision":"main","contextLength":8}),
            json!({"action":"memory-estimate","repository":"a/b","revision":"main","weightDtype":"int8"}),
        ] {
            assert!(runtime.block_on(estimate(&request)).is_err());
        }
    }
}
