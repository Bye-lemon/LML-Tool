//! Inference memory estimate: weights, KV cache and runtime overhead.
//! The method follows the public hf-mem project (MIT, Alvaro Bartolome); see README.
//! Only Safetensors headers are read, via HTTP Range requests. Weights are never downloaded.
use super::*;
use std::collections::{BTreeMap, HashMap};

#[path = "model_memory_gguf.rs"]
pub(crate) mod gguf;
#[path = "model_memory_kv.rs"]
mod kv;
#[path = "model_memory_local.rs"]
mod local;
#[path = "model_memory_onnx.rs"]
mod onnx;

const GIB: f64 = 1073741824.0;
const MIB: f64 = 1048576.0;
const UTILIZATION: f64 = 0.90;
const SGLANG_UTILIZATION: f64 = 0.88;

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
    /// Routed-expert tensors, which expert parallelism shards instead of tensor parallelism.
    expert_params: u64,
    expert_bytes: u64,
}

/// Routed experts are sharded by EP; shared experts and routers follow TP.
fn is_routed_expert(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.contains("shared_expert") || lower.contains("shared_experts") {
        return false;
    }
    lower.contains(".experts.")
        || lower.contains("experts.")
        || lower.contains("_exps")
        || lower.contains("ffn_expert")
        || lower.contains("block_sparse_moe")
}

impl Weights {
    fn add(&mut self, dtype: &str, params: u64, bytes: u64) {
        self.add_tensor(dtype, params, bytes, false);
    }

    fn add_tensor(&mut self, dtype: &str, params: u64, bytes: u64, expert: bool) {
        self.params = self.params.saturating_add(params);
        self.bytes = self.bytes.saturating_add(bytes);
        if expert {
            self.expert_params = self.expert_params.saturating_add(params);
            self.expert_bytes = self.expert_bytes.saturating_add(bytes);
        }
        let entry = self.dtypes.entry(dtype.to_owned()).or_default();
        entry.params = entry.params.saturating_add(params);
        entry.bytes = entry.bytes.saturating_add(bytes);
    }

    fn merge(&mut self, other: &Weights) {
        self.params = self.params.saturating_add(other.params);
        self.bytes = self.bytes.saturating_add(other.bytes);
        self.expert_params = self.expert_params.saturating_add(other.expert_params);
        self.expert_bytes = self.expert_bytes.saturating_add(other.expert_bytes);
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
        // Expert tensors may change precision too; keep their totals in step with the cast.
        if self.expert_bytes > 0 && self.bytes > 0 {
            result.expert_bytes =
                ((self.expert_bytes as u128 * result.bytes as u128) / self.bytes as u128) as u64;
            result.expert_params = self.expert_params;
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
        weights.add_tensor(dtype, params, end - begin, is_routed_expert(name));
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

#[derive(Clone)]
struct Shape {
    hidden: u64,
    layers: u64,
    heads: u64,
    kv_heads: u64,
    head_dim: u64,
    intermediate: u64,
    vocab: u64,
    max_tokens: Option<u64>,
    sliding_window: Option<u64>,
    layer_types: Vec<String>,
    moe: bool,
    active_experts: u64,
    /// Total routed experts (num_experts), used for the EP shard count.
    experts: u64,
    moe_intermediate: Option<u64>,
    /// Bytes of one RoPE position table (positions x head_dim x 2), 0 when not applicable.
    rope_table: u64,
    /// Linear-attention (GDN/KDA) value heads and head width, used for the scratch buffer.
    linear_value_heads: u64,
    linear_value_head_dim: u64,
    /// Extra CUDA streams some checkpoints request; 1 means the default single stream.
    hc_mult: u64,
    /// Smallest positive compression ratio, when the checkpoint uses compressed attention.
    compress_ratio: Option<u64>,
    /// Indexer head width for compressed attention caches.
    index_head_dim: Option<u64>,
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
    let max_tokens = number(
        text,
        &[
            "max_position_embeddings",
            "max_seq_len",
            "n_positions",
            "seq_length",
            "n_ctx",
        ],
    );
    let rope_table = if (text.get("rope_theta").is_some()
        || number(text, &["qk_rope_head_dim"]).unwrap_or(0) > 0)
        && max_tokens.is_some()
    {
        max_tokens
            .unwrap_or(0)
            .saturating_mul(head_dim)
            .saturating_mul(2)
    } else {
        0
    };
    let compress_ratio = text["compress_ratios"].as_array().and_then(|items| {
        items
            .iter()
            .filter_map(|item| item.as_u64())
            .filter(|value| *value > 0)
            .min()
    });
    Ok(Shape {
        hidden,
        layers,
        heads,
        kv_heads,
        head_dim,
        intermediate,
        vocab,
        max_tokens,
        sliding_window,
        layer_types,
        moe: experts > 1,
        experts,
        active_experts,
        moe_intermediate: number(text, &["moe_intermediate_size"]),
        rope_table,
        linear_value_heads: number(text, &["linear_num_value_heads"]).unwrap_or(0),
        linear_value_head_dim: number(text, &["linear_value_head_dim"]).unwrap_or(0),
        hc_mult: number(text, &["hc_mult"]).unwrap_or(1).max(1),
        compress_ratio,
        index_head_dim: number(text, &["index_head_dim", "indexer_head_dim"]),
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

#[derive(Clone, Copy)]
struct Hardware {
    context: f64,
    fast: bool,
    hopper: bool,
}

/// CUDA context reservation, interpolated from measured points; fast marks >=70 GiB cards.
fn hardware(gpu_gib: f64) -> Hardware {
    let points = [
        (16.0, 0.14),
        (24.0, 0.29),
        (48.0, 0.52),
        (80.0, 0.52),
        (140.0, 0.70),
    ];
    let context = if gpu_gib <= points[0].0 {
        points[0].1
    } else {
        let mut value = points[points.len() - 1].1;
        for pair in points.windows(2) {
            let (left, low) = pair[0];
            let (right, high) = pair[1];
            if gpu_gib <= right {
                value = low + (high - low) * (gpu_gib - left) / (right - left);
                break;
            }
        }
        value
    };
    Hardware {
        context,
        fast: gpu_gib >= 70.0,
        hopper: gpu_gib >= 120.0,
    }
}

/// Concurrent sequences the engine keeps resident by default.
fn default_sequences(engine: kv::Engine, hardware: &Hardware) -> f64 {
    match engine {
        kv::Engine::Sglang => 2048.0,
        kv::Engine::Vllm => {
            if hardware.hopper {
                1024.0
            } else {
                256.0
            }
        }
    }
}

/// CUDA graph capture capacity, which bounds how many sequences the pools cover.
fn graph_capacity(engine: kv::Engine, gpu_gib: f64, tp: u64) -> f64 {
    if engine == kv::Engine::Vllm {
        return 512.0;
    }
    if gpu_gib < 20.0 {
        8.0
    } else if gpu_gib < 35.0 {
        if tp < 4 {
            48.0
        } else {
            160.0
        }
    } else if gpu_gib < 60.0 {
        if tp < 4 {
            32.0
        } else {
            160.0
        }
    } else if tp < 4 && gpu_gib < 160.0 {
        256.0
    } else {
        512.0
    }
}

/// llama.cpp keeps one compute buffer plus a runtime reservation and no CUDA graphs.
fn llama_overhead(shape: &Shape, tokens: u64, gpu_gib: f64) -> (u64, u64, u64) {
    let hidden = shape.hidden as f64;
    let intermediate = shape.intermediate as f64;
    let ceiling = shape.max_tokens.unwrap_or(tokens).max(tokens) as f64;
    let compute = if hidden > 0.0 {
        0.04 * GIB + 4.0 * 512.0 * (4.0 * hidden + intermediate) + 2.0 * 512.0 * ceiling
    } else {
        0.15 * GIB
    };
    let runtime = if gpu_gib <= 16.0 {
        0.13
    } else if gpu_gib <= 24.0 {
        0.24
    } else if gpu_gib >= 120.0 {
        0.60
    } else {
        0.47
    };
    (compute.max(0.0) as u64, 0, (runtime * GIB) as u64)
}

/// Peak activations, CUDA graph pools and runtime reservations for one GPU.
///
/// Activations follow the requested context on purpose: this tool answers "if the whole
/// workload sits in one forward pass, what does it cost", not vLLM's chunked profile run.
/// Pools (SGLang token pool, RoPE tables) scale with the declared context ceiling instead.
fn overhead_bytes(
    shape: &Shape,
    tokens: u64,
    batch: u64,
    gpu_gib: f64,
    engine: kv::Engine,
    tp: u64,
) -> (u64, u64, u64) {
    let hardware = hardware(gpu_gib);
    let ranks = tp.max(1) as f64;
    let hidden = shape.hidden as f64;
    let layers = shape.layers as f64;
    let intermediate = if shape.moe {
        shape
            .moe_intermediate
            .map(|value| value.saturating_mul(shape.active_experts.max(1)))
            .unwrap_or(shape.intermediate) as f64
    } else {
        shape.intermediate as f64
    };
    let vocab = shape.vocab as f64;
    let head_dim = shape.head_dim.max(1) as f64;
    let tokens_f = tokens as f64;
    let ceiling = shape.max_tokens.unwrap_or(tokens).max(tokens) as f64;
    let capacity = default_sequences(engine, &hardware);
    let graph_capacity = graph_capacity(engine, gpu_gib, tp);
    let bounded = tokens_f
        .min((batch as f64).max(capacity.min(graph_capacity)))
        .max(1.0);
    let fraction = ((tokens_f - 2048.0) / 6144.0).clamp(0.0, 1.0);
    let moe = if shape.moe { 1.0 } else { 0.0 };
    let hybrid = if shape.linear_layers { 1.0 } else { 0.0 };

    let graph_small =
        0.16 * GIB + layers * (5.4 * MIB + moe * 5.6 * MIB) + 6174.0 * (hidden + intermediate);
    let graph_large = 0.29 * GIB
        + layers * (moe * 12.9 * MIB + hybrid * 7.6 * MIB + 248.8 * hidden)
        + 23908.0 * (hidden + intermediate);
    let small_pool = graph_small * (0.05 + 0.95 * bounded / 256.0);
    let large_pool = graph_large * (0.05 + 0.95 * bounded / 1024.0);
    let mut graphs = small_pool + fraction * (large_pool - small_pool);
    if engine == kv::Engine::Vllm && !hardware.hopper {
        graphs -= 0.14 * GIB * bounded / 256.0 * (1.0 - fraction);
    }
    let head_factor = (head_dim / 128.0).min(1.0);
    if engine == kv::Engine::Sglang && hardware.fast && !hardware.hopper && tp > 1 {
        graphs += 0.35 * GIB * bounded / 256.0 * head_factor;
    }
    let streams = shape.hc_mult.max(1) as f64;
    if streams > 1.0 && engine == kv::Engine::Vllm {
        graphs = graphs.max(4.0 * layers * bounded * (hidden * streams + intermediate / ranks));
    }

    let query_width = (shape.heads.max(1) * shape.head_dim.max(1)) as f64;
    let activation_width = (hidden + hidden.max(query_width / ranks)) / 2.0;
    // Only the last token of each request produces logits.
    let logits = 4.0 * vocab * batch as f64;
    let mut activations = if engine == kv::Engine::Sglang && !hardware.hopper {
        0.9 * GIB + tokens_f * (32.0 * activation_width + 2.6 * intermediate / ranks) + logits
    } else {
        let small = 2048.0 * (6.6 * intermediate / ranks + 24.0 * activation_width);
        let mut workspace = if hardware.hopper {
            (if engine == kv::Engine::Vllm {
                0.55
            } else {
                0.70
            }) + 0.35 / ranks
        } else {
            0.72 / ranks
        };
        if engine == kv::Engine::Sglang {
            workspace *= (hidden / 4096.0).min(1.0);
        }
        let large = workspace * GIB + 8192.0 * 13.2 * activation_width;
        let base = if tokens <= 2048 {
            tokens_f / 2048.0 * small
        } else if tokens >= 8192 {
            large + (tokens_f - 8192.0) * 13.2 * activation_width
        } else {
            small + fraction * (large - small)
        };
        base + logits
    };
    if streams > 1.0 {
        activations += tokens_f * hidden * (streams - 1.0) * 4.0;
    }
    if shape.linear_layers && shape.linear_value_heads > 0 {
        let width = shape.linear_value_head_dim.max(1) as f64;
        let local_width = (shape.linear_value_heads as f64 / ranks).ceil() * width;
        let per_token = if engine == kv::Engine::Vllm {
            24.0
        } else {
            96.0
        };
        activations += tokens_f * local_width * per_token;
    }

    // RoPE tables and compressed-attention buffers stay resident for the declared ceiling.
    let mut buffers = shape.rope_table as f64;
    if let (Some(ratio), true) = (shape.compress_ratio, engine == kv::Engine::Vllm) {
        let ratio = ratio.max(1) as f64;
        let keys = (ceiling / ratio).ceil();
        buffers += tokens_f.min(4.0)
            * (keys + shape.sliding_window.unwrap_or(0) as f64 + tokens_f)
            * head_dim
            * 2.0;
        if shape.index_head_dim.is_some() {
            activations += tokens_f.min(capacity) * keys * 4.0;
        }
    }

    let mut communication = if tp > 1 {
        match engine {
            kv::Engine::Vllm => {
                if hardware.hopper {
                    GIB
                } else if hardware.fast {
                    0.65 * GIB
                } else {
                    0.1 * GIB
                }
            }
            kv::Engine::Sglang => {
                if hardware.fast {
                    if tp >= 4 && !hardware.hopper {
                        1.35 * GIB
                    } else {
                        GIB
                    }
                } else {
                    0.5 * GIB
                }
            }
        }
    } else {
        0.0
    };
    if engine == kv::Engine::Vllm && hardware.hopper && tp > 1 {
        communication += 0.5 * GIB * bounded / 256.0;
    }
    if shape.moe && tp > 1 {
        let active = shape.active_experts.max(1) as f64;
        match engine {
            kv::Engine::Vllm => {
                communication += if hardware.hopper {
                    GIB
                } else if hardware.fast {
                    0.5 * GIB
                } else {
                    0.1 * GIB
                };
                if !hardware.hopper {
                    activations += tokens_f * 4.0 * hidden * active;
                }
            }
            kv::Engine::Sglang => {
                communication += if hardware.hopper {
                    (0.9 + 0.6 * (1.0 - 2.0 / ranks).max(0.0)) * GIB
                } else {
                    0.15 * GIB
                };
                activations += tokens_f * 4.0 * hidden * active;
            }
        }
    }

    let mut non_torch =
        (0.27 * GIB / 256.0 + fraction * (0.87 * GIB / 1024.0 - 0.27 * GIB / 256.0)) * bounded;
    if !hardware.hopper {
        non_torch *= head_factor;
    }
    // SGLang keeps a token pool for the declared ceiling, not just this request.
    let pool = if engine == kv::Engine::Sglang {
        (capacity + 1.0) * ceiling * 4.0
    } else {
        0.0
    };
    // Keep at least 1 GiB of activation headroom for warmup and profiling spikes.
    let startup = (GIB - activations).max(0.0);
    let runtime = non_torch + hardware.context * GIB + communication + pool + buffers + startup;

    (
        activations.max(0.0) as u64,
        graphs.max(0.0) as u64,
        runtime.max(0.0) as u64,
    )
}

#[derive(Clone, Copy)]
struct Tower {
    hidden: u64,
    intermediate: u64,
    positions: u64,
    gated: bool,
}

#[derive(Clone)]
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
    engine: kv::Engine,
    tp: u64,
    batched: u64,
    speculative: u64,
    state_capacity: u64,
}

pub async fn estimate_local(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
    local::estimate(&state.memory_cache, request).await
}

pub async fn local_sweep(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
    local::sweep(&state.memory_cache, request).await
}

/// Hugging Face is the default source; when it fails the same request is retried on HF-Mirror.
fn mirror_fallback(request: &Value) -> bool {
    matches!(
        request["source"].as_str(),
        None | Some("") | Some("huggingface")
    )
}

fn transport_failure(message: &str) -> bool {
    // Local validation messages are produced before any request leaves the process.
    if [
        "只允许",
        "格式",
        "仅支持",
        "必须",
        "无效",
        "为空",
        "至少",
        "上限",
        "不能为空",
    ]
    .iter()
    .any(|needle| message.contains(needle))
    {
        return false;
    }
    let lower = message.to_ascii_lowercase();
    [
        "失败",
        "超时",
        "连接",
        "请求",
        "响应",
        "http",
        "无法访问",
        "error sending",
        "timed out",
        "timeout",
        "connect",
        "dns",
        "resolve",
        "network",
        "tcp",
        "tls",
        "certificate",
        "proxy",
        "429",
        "502",
        "503",
        "504",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

pub async fn estimate(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
    match estimate_source(state, request).await {
        Ok(value) => Ok(value),
        Err(error) if mirror_fallback(request) && transport_failure(&error) => {
            let mut retry = request.clone();
            retry["source"] = json!("hf-mirror");
            match estimate_source(state, &retry).await {
                Ok(mut value) => {
                    value["fallback"] = json!("hf-mirror");
                    if let Some(source) = value.get_mut("source") {
                        *source = json!("hf-mirror");
                    }
                    Ok(value)
                }
                Err(mirror) => Err(format!("{error}；HF-Mirror 回退失败：{mirror}")),
            }
        }
        Err(error) => Err(error),
    }
}

/// Total memory across the context axis, so the UI can draw how the estimate moves.
pub async fn sweep(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
    let base = estimate(state, request).await?;
    let declared = base["contextLength"].as_u64().unwrap_or(0);
    if declared < 64 {
        return Ok(json!({"points": [], "declaredTokens": declared}));
    }
    let steps = 12u64;
    let mut points = Vec::new();
    for index in 1..=steps {
        let tokens = (declared as f64 * index as f64 / steps as f64).round() as u64;
        let tokens = tokens.clamp(32, declared);
        let mut retry = request.clone();
        retry["contextLength"] = json!(tokens);
        if let Ok(value) = estimate(state, &retry).await {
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

async fn estimate_source(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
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
    let engine_label = request["engine"].as_str().unwrap_or("vllm");
    let engine = kv::Engine::parse(engine_label)
        .ok_or_else(|| format!("引擎仅支持 vllm 或 sglang，收到 {engine_label}"))?;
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
    let requested_files = weight_files(request)?;

    let listing = listing(state, request).await?;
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
        engine,
        tp,
        batched,
        speculative,
        state_capacity,
    };
    if let Some(names) = requested_files {
        let chosen = resolve_files(&names, &files)?;
        if chosen[0].0.ends_with(".gguf") {
            return estimate_gguf(state, &ctx, &files, chosen).await;
        }
        if chosen[0].0.ends_with(".onnx") {
            return onnx::estimate(&state.meta_cache, &ctx, &chosen, &files).await;
        }
        return estimate_safetensors(state, &ctx, &files, Some(chosen)).await;
    }
    if files.iter().any(|(name, _)| name == "model_index.json") {
        return Err("暂不支持 Diffusers 管线的显存估算".into());
    }
    if files
        .iter()
        .any(|(name, size)| name.ends_with(".safetensors") && *size >= 8)
    {
        return estimate_safetensors(state, &ctx, &files, None).await;
    }
    if files
        .iter()
        .any(|(name, size)| name.ends_with(".gguf") && *size >= 8)
    {
        return estimate_gguf(state, &ctx, &files, Vec::new()).await;
    }
    if files
        .iter()
        .any(|(name, size)| name.ends_with(".onnx") && *size >= 8)
    {
        let names = onnx::select(&files)?;
        let chosen = resolve_files(&names, &files)?;
        return onnx::estimate(&state.meta_cache, &ctx, &chosen, &files).await;
    }
    Err("仓库中没有 Safetensors、GGUF 或 ONNX 权重".into())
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
    state: &ModelResourcesState,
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
                match fetch_json(
                    &state.meta_cache,
                    &ctx.source,
                    &ctx.repository,
                    &ctx.revision,
                    index_file,
                )
                .await
                {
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

    let config_value = fetch_json(
        &state.meta_cache,
        &ctx.source,
        &ctx.repository,
        &ctx.revision,
        "config.json",
    )
    .await?;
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
            &state.meta_cache,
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
    let mut plan = kv::Plan::from_config(text, &config_value)?;
    plan.set_speculative(ctx.speculative);
    let (state_layers, compressed) = state_summary(&plan);
    if shape.linear_layers && state_layers == 0 {
        warnings.push(
            "含线性注意力/状态空间层，但未读到状态维度：状态缓存按 0 计，结果可能偏低。".into(),
        );
    }
    if compressed {
        warnings.push("检测到压缩注意力：按元数据分块估算，实际页面池与引擎版本相关。".into());
    }
    if ctx.tp > 1 && shape.moe {
        warnings.push(
            "MoE 权重按张量并行均分估算（等价于 EP=TP）；若实际专家并行度不同，专家权重与激活需按 EP 复核。"
                .into(),
        );
    }
    if ctx.speculative > 0 {
        warnings
            .push("已按投机解码计入草稿层缓存；MTP 草稿层需模型元数据声明 mtp 才会计入。".into());
    }

    let client = client(false)?;
    let mut weights = Weights::default();
    let mut tensor_count = 0usize;
    for (name, size) in &selected {
        let value = safetensors_header(&state.meta_cache, ctx, &client, name, *size).await?;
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
    let names: Vec<&str> = selected.iter().map(|(name, _)| name.as_str()).collect();
    let key = model_key(ctx, "safetensors", &names);
    let model = match state.memory_cache.lookup(&key) {
        Some(model) => model,
        None => {
            let model = Assembly {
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
                plan: Some(plan),
                encoder,
                warnings,
                notes: vec![
                    "权重按 Safetensors 头部统计；权重精度转换只在浮点张量上生效。".into(),
                    "KV 缓存按层类型、页对齐、上下文与批大小计算，含状态层与压缩注意力。".into(),
                    "运行时开销按所选引擎的分段经验模型估算：激活按上下文长度外推，含计算图池、CUDA 上下文与张量并行通信缓冲。".into(),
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
            state.memory_cache.store(key, model.clone());
            model
        }
    };
    assemble(with_workload(model, ctx))
}

/// Replays one cached model against the current workload parameters.
fn with_workload(model: Assembly, ctx: &Ctx) -> Assembly {
    apply_workload(
        model,
        &ctx.weight_dtype,
        &ctx.kv_dtype,
        ctx.requested_context,
        ctx.batch,
        ctx.gpu_gib,
        ctx.engine,
        ctx.tp,
        ctx.batched,
        ctx.state_capacity,
        ctx.speculative,
    )
}

#[allow(clippy::too_many_arguments)]
pub(super) fn apply_workload(
    mut model: Assembly,
    weight_dtype: &str,
    kv_dtype: &str,
    requested_context: u64,
    batch: u64,
    gpu_gib: Option<f64>,
    engine: kv::Engine,
    tp: u64,
    batched: u64,
    state_capacity: u64,
    speculative: u64,
) -> Assembly {
    model.weight_dtype = weight_dtype.to_owned();
    model.kv_dtype = kv_dtype.to_owned();
    model.requested_context = requested_context;
    model.batch = batch;
    model.gpu_gib = gpu_gib;
    model.engine = engine;
    model.tp = tp;
    model.batched = batched;
    model.state_capacity = state_capacity;
    if let Some(plan) = model.plan.as_mut() {
        plan.set_speculative(speculative);
    }
    model
}

pub(super) fn cached_model(cache: &ModelMemoryCache, key: &str) -> Option<Assembly> {
    cache.lookup(key)
}

pub(super) fn remember_model(cache: &ModelMemoryCache, key: String, model: &Assembly) {
    cache.store(key, model.clone());
}

fn model_key(ctx: &Ctx, format: &str, files: &[&str]) -> String {
    super::meta_cache::key(&[
        "model",
        &ctx.source,
        &ctx.repository,
        &ctx.revision,
        format,
        &files.join(","),
    ])
}

/// Parsed models are immutable per pinned revision, so re-estimating only replays the
/// workload arithmetic instead of re-reading metadata.
#[derive(Clone, Default)]
pub struct ModelMemoryCache(std::sync::Arc<std::sync::Mutex<HashMap<String, Assembly>>>);

impl ModelMemoryCache {
    fn lookup(&self, key: &str) -> Option<Assembly> {
        self.0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .get(key)
            .cloned()
    }

    fn store(&self, key: String, model: Assembly) {
        let mut cache = self.0.lock().unwrap_or_else(|error| error.into_inner());
        if cache.len() >= 8 && !cache.contains_key(&key) {
            cache.clear();
        }
        cache.insert(key, model);
    }
}

fn state_summary(plan: &kv::Plan) -> (u64, bool) {
    let kinds = plan.kinds();
    (kinds.state, plan.uses_compressed())
}

#[derive(Clone)]
pub(super) struct Assembly {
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
    plan: Option<kv::Plan>,
    engine: kv::Engine,
    tp: u64,
    batched: u64,
    state_capacity: u64,
    warnings: Vec<String>,
    notes: Vec<String>,
}

/// Busiest-card share of routed experts: vLLM pads the expert count to a multiple of
/// the expert-parallel size, so a rank holds ceil(experts / ep) whole experts.
fn expert_share(total: u64, experts: u64, ep: u64) -> u64 {
    if ep <= 1 || experts == 0 {
        return total;
    }
    let per_rank = experts.div_ceil(ep).min(experts);
    total.saturating_mul(per_rank).div_ceil(experts)
}

/// Busiest-card share when a runtime splits layers across GPUs instead of tensors.
fn layer_split_share(total: u64, layers: u64, tp: u64) -> u64 {
    if tp <= 1 || layers == 0 {
        return total;
    }
    let per_card_layers = layers.div_ceil(tp).max(1);
    total.saturating_mul(per_card_layers).div_ceil(layers)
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
        plan,
        engine,
        tp,
        batched,
        state_capacity,
        mut warnings,
        notes,
    } = assembly;
    let state_layers = plan.as_ref().map(|plan| plan.kinds().state).unwrap_or(0);

    let kv_label = match kv_dtype.as_str() {
        "fp8" => "F8_E4M3",
        "fp16" => "F16",
        "bf16" => "BF16",
        "fp32" => "F32",
        _ => auto_kv.as_str(),
    };
    let kv_label = kv::Kv::parse(kv_label)
        .map(kv::Kv::label)
        .unwrap_or(kv_label);
    let kv_bytes_per = match kv_label {
        "F32" => 4,
        "F16" | "BF16" => 2,
        "F8_E4M3" | "FP8" | "FP8_DS_MLA" => 1,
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
        match &plan {
            Some(plan) => {
                let mut dtype = kv::Kv::parse(kv_label).unwrap_or(kv::Kv::BF16);
                if kv_dtype == "fp8" {
                    dtype = kv::Kv::F8;
                }
                let (bytes, kinds) = plan.cache(&kv::Query {
                    tokens,
                    batch,
                    batched,
                    tp,
                    dtype,
                    engine,
                    state_capacity: if state_capacity == 0 {
                        batch
                    } else {
                        state_capacity
                    },
                });
                if plan.uses_compressed() {
                    warnings.push(
                        "检测到压缩/稀疏注意力：按元数据与固定分块估算，页面池与工作区随引擎版本变化。"
                            .into(),
                    );
                }
                (bytes, kinds.full, kinds.sliding.saturating_add(kinds.state))
            }
            None => kv_cache_bytes(&shape, tokens, batch, kv_bytes_per)?,
        }
    } else {
        (0, 0, 0)
    };
    let format_is_gguf = format == "gguf";
    let (activations, graphs, runtime) = if format_is_gguf {
        llama_overhead(&shape, tokens, gpu_gib.unwrap_or(80.0))
    } else {
        overhead_bytes(&shape, tokens, batch, gpu_gib.unwrap_or(80.0), engine, tp)
    };
    let encoder_peak = encoder_bytes(encoder.as_ref(), tokens);
    let overhead = activations
        .saturating_add(graphs)
        .saturating_add(runtime)
        .saturating_add(encoder_peak);
    // GGUF is sharded by layer count (llama.cpp -ts), so the busiest card carries the
    // rounded-up layer share; safetensors shards by tensor parallelism and divides evenly.
    let expert_parallel =
        shape.moe && shape.experts > 1 && casted.expert_bytes > 0 && !format_is_gguf;
    let expert_per_gpu = if format_is_gguf {
        layer_split_share(casted.expert_bytes, shape.layers, tp)
    } else if expert_parallel {
        // Routed experts follow EP (= TP here); attention and shared experts follow TP.
        expert_share(casted.expert_bytes, shape.experts, tp)
    } else {
        casted.expert_bytes
    };
    let weights_per_gpu = if format_is_gguf {
        layer_split_share(casted.bytes, shape.layers, tp)
    } else if expert_parallel && tp > 1 {
        let dense_per_gpu = casted
            .bytes
            .saturating_sub(casted.expert_bytes)
            .div_ceil(tp);
        dense_per_gpu.saturating_add(expert_per_gpu)
    } else {
        casted.bytes.div_ceil(tp)
    };
    // The cache plan reports the cluster total; the page answers per GPU.
    let kv_per_gpu = if format_is_gguf {
        layer_split_share(kv_bytes, shape.layers, tp)
    } else if tp > 1 {
        kv_bytes.div_ceil(tp)
    } else {
        kv_bytes
    };
    let total = weights_per_gpu
        .saturating_add(kv_per_gpu)
        .saturating_add(overhead);
    if expert_parallel && tp > 1 && shape.experts % tp != 0 {
        warnings.push(format!(
            "专家数 {} 不能被张量并行 {} 整除：按每卡 ceil({}/{}) 个专家估算（vLLM 会补齐专家）。",
            shape.experts, tp, shape.experts, tp
        ));
    }
    let utilization = if engine == kv::Engine::Sglang {
        SGLANG_UTILIZATION
    } else {
        UTILIZATION
    };
    let recommended = ((total as f64) / utilization).ceil() as u64;
    let usable = gpu_gib.map(|value| (value * GIB * utilization) as u64);
    let fits = usable.map(|usable| total <= usable);
    if let Some(fits) = fits {
        if !fits {
            warnings.push(format!(
                "估算总量超过所选显存的 {}% 可用额度。",
                (utilization * 100.0).round() as u64
            ));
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
        "maxTokens": max_tokens,
        "batchSize": batch,
        "weightDtype": weight_dtype,
        "engine": engine.label(),
        "tensorParallel": tp,
        "maxNumBatchedTokens": batched,
        "weights": {
            "bytes": weights_per_gpu,
            "totalBytes": casted.bytes,
            "parameters": casted.params,
            "dtypes": dtypes,
            "expertBytes": expert_per_gpu,
            "expertTotalBytes": casted.expert_bytes,
            "expertParameters": casted.expert_params,
            "experts": shape.experts,
            "expertParallel": if expert_parallel { tp } else { 1 },
        },
        "kvCache": {
            "bytes": kv_per_gpu,
            "dtype": kv_label,
            "stateLayers": state_layers,
            "tokens": tokens,
            "batchSize": batch,
            "fullLayers": full_layers,
            "otherLayers": other_layers,
            "pageSize": kv::BLOCK,
            "perTokenBytes": kv_per_gpu.checked_div(tokens.saturating_mul(batch)).unwrap_or(0),
            "kvHeads": shape.kv_heads,
            "headDim": shape.head_dim,
            "layers": shape.layers,
            "slidingWindow": shape.sliding_window,
        },
        "shape": {
            "hidden": shape.hidden,
            "layers": shape.layers,
            "heads": shape.heads,
            "kvHeads": shape.kv_heads,
            "headDim": shape.head_dim,
            "intermediate": shape.intermediate,
            "vocab": shape.vocab,
            "mlaRank": shape.mla_rank,
            "ropeDim": shape.rope_dim,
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
        "utilization": utilization,
        "gpuMemoryBytes": gpu_gib.map(|value| (value * GIB) as u64),
        "usableGpuMemoryBytes": usable,
        "fits": fits,
        "warnings": warnings,
        "notes": notes,
    }))
}

async fn estimate_gguf(
    state: &ModelResourcesState,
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
    if gguf_state_layers(&model_type) {
        warnings.push(
            "GGUF 元数据未声明逐层类型：若含线性注意力或状态空间层，其状态缓存未计入，结果可能偏低。"
                .into(),
        );
    }
    let names: Vec<&str> = chosen.iter().map(|(name, _)| name.as_str()).collect();
    let key = model_key(ctx, "gguf", &names);
    let model = match state.memory_cache.lookup(&key) {
        Some(model) => model,
        None => {
            let model = Assembly {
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
                plan: None,
                encoder: None,
                warnings,
                notes: vec![
                    "权重按 GGUF 张量偏移与文件大小统计，未读取权重数据。".into(),
                    "KV 缓存按 GGUF 元数据的层数、KV 头数与上下文计算。".into(),
                    "运行时开销按 llama.cpp 的 compute buffer 与运行时预留口径估算，不计 CUDA 图。"
                        .into(),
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
            state.memory_cache.store(key, model.clone());
            model
        }
    };
    assemble(with_workload(model, ctx))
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

fn gguf_state_layers(arch: &str) -> bool {
    let arch = arch.to_ascii_lowercase();
    [
        "mamba", "ssm", "rwkv", "jamba", "zamba", "bamba", "nemotron",
    ]
    .iter()
    .any(|needle| arch.contains(needle))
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
            heads,
            kv_heads,
            head_dim,
            intermediate,
            vocab,
            max_tokens: gguf_uint(header, &key("context_length")),
            sliding_window: gguf_uint(header, &key("attention.sliding_window"))
                .filter(|value| *value > 0),
            layer_types: Vec::new(),
            moe: experts > 1,
            experts,
            active_experts,
            moe_intermediate: gguf_uint(header, &key("expert_feed_forward_length")),
            rope_table: 0,
            linear_value_heads: 0,
            linear_value_head_dim: 0,
            hc_mult: 1,
            compress_ratio: None,
            index_head_dim: None,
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

pub async fn list_files(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
    match list_files_source(state, request).await {
        Ok(value) => Ok(value),
        Err(error) if mirror_fallback(request) && transport_failure(&error) => {
            let mut retry = request.clone();
            retry["source"] = json!("hf-mirror");
            list_files_source(state, &retry)
                .await
                .map_err(|mirror| format!("{error}；HF-Mirror 回退失败：{mirror}"))
        }
        Err(error) => Err(error),
    }
}

async fn list_files_source(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
    let source = hubs::source(request)?;
    let repository = field(request, "repository")?;
    let revision = field(request, "revision")?;
    if !safe_path(repository) || repository.split('/').count() != 2 {
        return Err("模型仓库格式为 组织/仓库".into());
    }
    if !safe_path(revision) {
        return Err("版本格式无效".into());
    }
    let listing = listing(state, request).await?;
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
            if let Ok(index) =
                fetch_json(&state.meta_cache, source, repository, &sha, index_file).await
            {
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

/// Reads a Safetensors header and caches it: auto-refresh re-reads the same shards.
async fn safetensors_header(
    meta_cache: &super::meta_cache::MetaCache,
    ctx: &Ctx,
    client: &reqwest::Client,
    name: &str,
    size: u64,
) -> Result<Value, String> {
    let cache_key =
        super::meta_cache::key(&["hdr", &ctx.source, &ctx.repository, &ctx.revision, name]);
    if let Some(value) = meta_cache.get(&cache_key) {
        return Ok(value);
    }
    let url = hubs::download_url(&ctx.source, &ctx.repository, &ctx.revision, name)?;
    let first = read_range(client, &url, 0, 7, name).await?;
    let length = u64::from_le_bytes(
        first[..8]
            .try_into()
            .map_err(|_| "Safetensors 头部长度无效")?,
    );
    if length == 0 || length > 24 * 1024 * 1024 || 8 + length > size {
        return Err(format!("{name} 的头部长度无效或超过 24 MiB 限制"));
    }
    let header = read_range(client, &url, 8, 8 + length - 1, name).await?;
    let value: Value = serde_json::from_slice(&header)
        .map_err(|error| format!("{name} 的头部不是有效 JSON：{error}"))?;
    if length <= 8 * 1024 * 1024 {
        meta_cache.put(&cache_key, value.clone());
    }
    Ok(value)
}

async fn fetch_json(
    meta_cache: &super::meta_cache::MetaCache,
    source: &str,
    repository: &str,
    revision: &str,
    file: &str,
) -> Result<Value, String> {
    let cache_key = super::meta_cache::key(&["json", source, repository, revision, file]);
    if let Some(value) = meta_cache.get(&cache_key) {
        return Ok(value);
    }
    let url = hubs::download_url(source, repository, revision, file)?;
    let response = client(false)?
        .get(url)
        .send()
        .await
        .map_err(|error| format!("读取 {file} 失败：{error}"))?;
    let value = bounded_json(response)
        .await
        .map_err(|error| format!("读取 {file} 失败：{error}"))?;
    meta_cache.put(&cache_key, value.clone());
    Ok(value)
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
    fn mirror_fallback_targets_huggingface_only() {
        assert!(mirror_fallback(&json!({})));
        assert!(mirror_fallback(&json!({"source": "huggingface"})));
        assert!(!mirror_fallback(&json!({"source": "hf-mirror"})));
        assert!(!mirror_fallback(&json!({"source": "modelscope"})));
        assert!(transport_failure("读取 config.json 失败：连接被重置"));
        assert!(transport_failure("HTTP 429"));
        assert!(!transport_failure("模型仓库格式为 组织/仓库"));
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
            heads: 32,
            kv_heads: 8,
            head_dim: 128,
            intermediate: 14336,
            vocab: 152064,
            max_tokens: Some(32768),
            sliding_window: None,
            layer_types: vec!["full_attention".into(); 32],
            moe: false,
            experts: 0,
            active_experts: 1,
            moe_intermediate: None,
            rope_table: 0,
            linear_value_heads: 0,
            linear_value_head_dim: 0,
            hc_mult: 1,
            compress_ratio: None,
            index_head_dim: None,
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
    fn routed_expert_tensors_are_classified_by_name() {
        let header = json!({
            "__metadata__": {},
            "model.layers.0.self_attn.q_proj.weight": {"dtype": "BF16", "shape": [4, 4], "data_offsets": [0, 32]},
            "model.layers.0.mlp.experts.0.w1.weight": {"dtype": "BF16", "shape": [8, 4], "data_offsets": [32, 96]},
            "model.layers.0.mlp.experts.1.w1.weight": {"dtype": "BF16", "shape": [8, 4], "data_offsets": [96, 160]},
            "model.layers.0.mlp.shared_expert.w1.weight": {"dtype": "BF16", "shape": [4, 4], "data_offsets": [160, 192]}
        });
        let (weights, _) = header_weights(&header).unwrap();
        assert_eq!(weights.bytes, 192);
        assert_eq!(weights.expert_bytes, 128);
        assert_eq!(weights.expert_params, 64);
    }

    #[test]
    fn expert_parallel_shards_whole_experts_and_pads_the_remainder() {
        // 8 experts over 2 ranks: 4 each.
        assert_eq!(expert_share(800, 8, 2), 400);
        // 8 experts over 3 ranks: ceil(8/3) = 3 experts on the busiest rank.
        assert_eq!(expert_share(800, 8, 3), 300);
        // Fewer experts than ranks: every rank still holds one expert.
        assert_eq!(expert_share(800, 8, 32), 100);
        assert_eq!(expert_share(800, 8, 1), 800);
    }

    #[test]
    fn graph_pools_grow_with_moe_and_hybrid_layers() {
        let dense = shape();
        let mut moe = shape();
        moe.moe = true;
        let mut hybrid = shape();
        hybrid.linear_layers = true;
        let base = overhead_bytes(&dense, 32768, 1, 80.0, kv::Engine::Vllm, 1).1;
        let moe_graphs = overhead_bytes(&moe, 32768, 1, 80.0, kv::Engine::Vllm, 1).1;
        let hybrid_graphs = overhead_bytes(&hybrid, 32768, 1, 80.0, kv::Engine::Vllm, 1).1;
        assert!(moe_graphs > base, "MoE adds per-layer graph memory");
        assert!(hybrid_graphs > base, "hybrid adds per-layer graph memory");
    }

    #[test]
    fn runtime_carries_rope_tables_and_the_startup_floor() {
        let mut tiny = shape();
        tiny.hidden = 256;
        tiny.layers = 2;
        tiny.intermediate = 512;
        tiny.heads = 4;
        tiny.head_dim = 64;
        tiny.layer_types = vec!["full_attention".into(); 2];
        let (activations, _, runtime) = overhead_bytes(&tiny, 512, 1, 80.0, kv::Engine::Vllm, 1);
        assert!(activations < GIB as u64);
        let floor = GIB - activations as f64;
        assert!(
            runtime as f64 >= floor + hardware(80.0).context * GIB,
            "runtime {} must include the startup floor {}",
            runtime,
            floor
        );

        let mut roped = shape();
        roped.rope_table = 8 * 1024 * 1024;
        let with_rope = overhead_bytes(&roped, 32768, 1, 80.0, kv::Engine::Vllm, 1).2;
        let without_rope = overhead_bytes(&shape(), 32768, 1, 80.0, kv::Engine::Vllm, 1).2;
        assert_eq!(with_rope - without_rope, 8 * 1024 * 1024);
    }

    #[test]
    fn linear_attention_scratch_scales_with_tokens() {
        let mut value = shape();
        value.linear_layers = true;
        value.linear_value_heads = 32;
        value.linear_value_head_dim = 128;
        let with = overhead_bytes(&value, 4096, 1, 80.0, kv::Engine::Vllm, 1).0;
        value.linear_value_heads = 0;
        let without = overhead_bytes(&value, 4096, 1, 80.0, kv::Engine::Vllm, 1).0;
        assert_eq!(with - without, 4096 * 32 * 128 * 24);
    }

    #[test]
    fn extra_streams_add_activation_and_a_graph_floor() {
        let mut value = shape();
        value.hc_mult = 2;
        let with = overhead_bytes(&value, 4096, 1, 80.0, kv::Engine::Vllm, 1);
        let without = overhead_bytes(&shape(), 4096, 1, 80.0, kv::Engine::Vllm, 1);
        assert_eq!(with.0 - without.0, 4096 * 4096 * 4);
        assert!(with.1 >= without.1);
    }

    #[test]
    fn compressed_attention_adds_indexer_buffers() {
        let mut value = shape();
        value.compress_ratio = Some(4);
        value.index_head_dim = Some(64);
        let with = overhead_bytes(&value, 32768, 1, 80.0, kv::Engine::Vllm, 1);
        let without = overhead_bytes(&shape(), 32768, 1, 80.0, kv::Engine::Vllm, 1);
        assert!(with.0 > without.0, "indexer scores grow activations");
        assert!(with.2 > without.2, "compressed pages add a buffer");
    }

    #[test]
    fn sglang_pool_follows_the_declared_ceiling_not_the_request() {
        let mut value = shape();
        value.max_tokens = Some(131072);
        let (_, _, small) = overhead_bytes(&value, 2048, 1, 80.0, kv::Engine::Sglang, 1);
        let (_, _, large) = overhead_bytes(&value, 65536, 1, 80.0, kv::Engine::Sglang, 1);
        let expected = (2048.0 + 1.0) * 131072.0 * 4.0;
        assert!(
            (large as f64 - small as f64).abs() < expected * 0.25,
            "pool must be sized by the ceiling, so both requests pay nearly the same"
        );
    }

    #[test]
    fn layer_split_share_uses_the_busiest_card() {
        assert_eq!(layer_split_share(1000, 36, 1), 1000);
        assert_eq!(layer_split_share(1000, 36, 4), 250);
        // 34 layers over 4 cards leaves 9 on the busiest card.
        assert_eq!(layer_split_share(3400, 34, 4), 900);
    }

    #[test]
    fn qwen3_8b_reference_case_keeps_the_documented_numbers() {
        let mut value = shape();
        value.hidden = 4096;
        value.layers = 36;
        value.heads = 32;
        value.kv_heads = 8;
        value.head_dim = 128;
        value.intermediate = 12288;
        value.vocab = 151936;
        value.layer_types = vec!["full_attention".into(); 36];
        let (activations, graphs, runtime) =
            overhead_bytes(&value, 32768, 1, 80.0, kv::Engine::Vllm, 1);
        assert!(
            (activations as f64 / GIB - 2.37).abs() < 0.05,
            "activations {}",
            activations
        );
        assert!(
            (graphs as f64 / GIB - 0.20).abs() < 0.03,
            "graphs {}",
            graphs
        );
        assert!(
            (runtime as f64 / GIB - 0.74).abs() < 0.05,
            "runtime {}",
            runtime
        );
    }

    #[test]
    fn logits_scale_with_batch_not_with_sequence_capacity() {
        let one = overhead_bytes(&shape(), 4096, 1, 80.0, kv::Engine::Vllm, 1).0 as i128;
        let eight = overhead_bytes(&shape(), 4096, 8, 80.0, kv::Engine::Vllm, 1).0 as i128;
        // Only the logits buffer grows: 4 bytes per vocab per extra request.
        assert_eq!(eight - one, 4 * 152064 * 7);
    }

    #[test]
    fn tensor_parallel_shards_activations_and_adds_communication() {
        let one = overhead_bytes(&shape(), 32768, 1, 80.0, kv::Engine::Vllm, 1);
        let four = overhead_bytes(&shape(), 32768, 1, 80.0, kv::Engine::Vllm, 4);
        assert!(four.0 < one.0, "activations must shrink with ranks");
        assert!(four.2 > one.2, "runtime must include the NCCL buffer");
    }

    #[test]
    fn moe_activation_is_only_counted_when_sharded() {
        let mut expert = shape();
        expert.moe = true;
        expert.active_experts = 2;
        expert.moe_intermediate = Some(14336);
        let dense = overhead_bytes(&shape(), 4096, 1, 80.0, kv::Engine::Vllm, 2).0;
        let sharded = overhead_bytes(&expert, 4096, 1, 80.0, kv::Engine::Vllm, 2).0;
        // Sharded MoE adds tokens x 4 bytes x hidden x active experts on top of the dense width.
        assert!(sharded - dense >= 4096 * 4 * 4096 * 2);
        // The dense width is the only difference at one rank: no MoE activation term.
        let mut wide = shape();
        wide.intermediate = 14336 * 2;
        let single = overhead_bytes(&expert, 4096, 1, 80.0, kv::Engine::Vllm, 1).0;
        let plain = overhead_bytes(&wide, 4096, 1, 80.0, kv::Engine::Vllm, 1).0;
        assert_eq!(
            single, plain,
            "single GPU MoE keeps no extra activation term"
        );
    }

    #[test]
    fn llama_cpp_overhead_has_no_graphs_and_scales_with_the_card() {
        let (compute, graphs, runtime) = llama_overhead(&shape(), 32768, 16.0);
        assert_eq!(graphs, 0);
        assert!((runtime as f64 - 0.13 * GIB).abs() < 1024.0);
        assert!(compute > 0);
        let (_, _, hundred) = llama_overhead(&shape(), 32768, 141.0);
        assert!((hundred as f64 - 0.60 * GIB).abs() < 1024.0);
    }

    #[test]
    fn sglang_reserves_a_flat_activation_floor() {
        let small = overhead_bytes(&shape(), 512, 1, 80.0, kv::Engine::Sglang, 1).0 as f64;
        let vllm = overhead_bytes(&shape(), 512, 1, 80.0, kv::Engine::Vllm, 1).0 as f64;
        assert!(small > vllm, "SGLang keeps a 0.9 GiB activation base");
    }

    #[test]
    fn overhead_grows_with_context_and_gpu_memory() {
        let small = overhead_bytes(&shape(), 2048, 1, 24.0, kv::Engine::Vllm, 1);
        let large = overhead_bytes(&shape(), 32768, 1, 80.0, kv::Engine::Vllm, 1);
        assert!(large.0 > small.0);
        assert!(small.1 > 0);
        assert!(small.2 > 0);
        let sglang = overhead_bytes(&shape(), 32768, 1, 80.0, kv::Engine::Sglang, 1);
        assert!(sglang.0 >= large.0);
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
        let state = ModelResourcesState::default();
        let result = estimate(
            &state,
            &json!({
                "action": "memory-estimate",
                "source": "huggingface",
                "repository": "Qwen/Qwen2.5-0.5B-Instruct",
                "revision": "main",
                "contextLength": 4096,
                "batchSize": 1
            }),
        )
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
            let state = ModelResourcesState::default();
            assert!(runtime.block_on(estimate(&state, &request)).is_err());
        }
    }
}
