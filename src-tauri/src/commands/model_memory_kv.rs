//! Cache geometry ported from hf-mem 1.1.3 (MIT): layer kinds, state caches,
//! compressed attention, indexer caches and tensor-parallel sharding.
use super::*;

pub const BLOCK: u64 = 16;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Full,
    Sliding,
    State,
    None,
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Kinds {
    pub full: u64,
    pub sliding: u64,
    pub state: u64,
    pub none: u64,
}

impl Kinds {
    fn from_vec(kinds: &[Kind]) -> Self {
        let mut out = Self::default();
        for kind in kinds {
            match kind {
                Kind::Full => out.full += 1,
                Kind::Sliding => out.sliding += 1,
                Kind::State => out.state += 1,
                Kind::None => out.none += 1,
            }
        }
        out
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kv {
    F32,
    F16,
    BF16,
    F8,
    Fp8DsMla,
}

impl Kv {
    pub fn parse(label: &str) -> Option<Kv> {
        match label {
            "F32" => Some(Kv::F32),
            "F16" => Some(Kv::F16),
            "BF16" => Some(Kv::BF16),
            "F8_E4M3" | "FP8" => Some(Kv::F8),
            "FP8_DS_MLA" => Some(Kv::Fp8DsMla),
            _ => None,
        }
    }

    pub fn bytes(self) -> u64 {
        match self {
            Kv::F32 => 4,
            Kv::F16 | Kv::BF16 => 2,
            Kv::F8 | Kv::Fp8DsMla => 1,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Kv::F32 => "F32",
            Kv::F16 => "F16",
            Kv::BF16 => "BF16",
            Kv::F8 => "F8_E4M3",
            Kv::Fp8DsMla => "FP8_DS_MLA",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Engine {
    Vllm,
    Sglang,
}

impl Engine {
    pub fn parse(value: &str) -> Option<Engine> {
        match value {
            "vllm" => Some(Engine::Vllm),
            "sglang" => Some(Engine::Sglang),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Engine::Vllm => "vLLM",
            Engine::Sglang => "SGLang",
        }
    }
}

/// Engine defaults for --max-num-batched-tokens, following the sizes each runtime picks.
pub fn default_batched(engine: Engine, gpu_gib: f64) -> u64 {
    match engine {
        Engine::Sglang => {
            if gpu_gib < 20.0 {
                2048
            } else if gpu_gib < 60.0 {
                4096
            } else if gpu_gib < 160.0 {
                8192
            } else {
                16384
            }
        }
        Engine::Vllm => {
            if gpu_gib >= 160.0 {
                16384
            } else if gpu_gib >= 70.0 {
                8192
            } else {
                2048
            }
        }
    }
}

fn cdiv(a: u64, b: u64) -> u64 {
    if b == 0 {
        0
    } else {
        a.div_ceil(b)
    }
}

#[derive(Clone, Default)]
struct Linear {
    value_heads: u64,
    key_heads: u64,
    key_dim: u64,
    value_dim: u64,
    conv_kernel: u64,
    nested: bool,
}

#[derive(Clone, Default)]
struct Mamba {
    state: u64,
    inner: u64,
    groups: u64,
    kernel: u64,
}
/// One cache query: context, concurrency and the engine layout behind them.
#[derive(Clone, Copy)]
pub struct Query {
    pub tokens: u64,
    pub batch: u64,
    pub batched: u64,
    pub tp: u64,
    pub dtype: Kv,
    pub engine: Engine,
    pub state_capacity: u64,
}

/// Owned copy of everything the cache formulas need.
#[derive(Clone, Default)]
pub struct Plan {
    layers: u64,
    heads: u64,
    kv_heads: u64,
    head_dim: u64,
    hidden: u64,
    window: u64,
    rank: u64,
    rope: u64,
    global_kv: u64,
    global_dim: u64,
    swa_kv: u64,
    swa_dim: u64,
    index_dim: u64,
    indexer_types: Option<Vec<String>>,
    compress: Option<Vec<u64>>,
    kv_sources: Option<Vec<u64>>,
    index_sources: Option<Vec<u64>>,
    kinds: Vec<Kind>,
    linear: Option<Linear>,
    mamba: Option<Mamba>,
    ssm_fp32: bool,
    spec: u64,
    sconv: u64,
    conv_cache: u64,
    keep_state_dtype: bool,
}

fn strings(value: &Value) -> Option<Vec<String>> {
    value.as_array().map(|items| {
        items
            .iter()
            .map(|item| item.as_str().unwrap_or("").to_ascii_lowercase())
            .collect()
    })
}

fn ints(value: &Value) -> Option<Vec<u64>> {
    value
        .as_array()
        .map(|items| items.iter().filter_map(Value::as_u64).collect())
}

fn kind_of(name: &str) -> Kind {
    if ["sliding", "local", "chunked", "swa"]
        .iter()
        .any(|needle| name.contains(needle))
    {
        Kind::Sliding
    } else if [
        "linear",
        "conv",
        "mamba",
        "ssm",
        "recurrent",
        "delta",
        "rwkv",
        "lightning",
    ]
    .iter()
    .any(|needle| name.contains(needle))
    {
        Kind::State
    } else if ["mlp", "moe", "dummy"]
        .iter()
        .any(|needle| name.contains(needle))
    {
        Kind::None
    } else {
        Kind::Full
    }
}
impl Plan {
    pub fn from_config(text: &Value, root: &Value) -> Result<Self, String> {
        let layers = number(
            text,
            &["num_hidden_layers", "n_layer", "num_layers", "n_layers"],
        )
        .ok_or("config.json 缺少层数，无法估算")?;
        let heads = number(
            text,
            &["num_attention_heads", "n_heads", "n_head", "num_heads"],
        )
        .unwrap_or(1)
        .max(1);
        let hidden = number(text, &["hidden_size", "d_model", "n_embd", "dim"]).unwrap_or(0);
        let mut plan = Plan {
            layers,
            heads,
            kv_heads: number(
                text,
                &[
                    "num_key_value_heads",
                    "n_kv_heads",
                    "num_kv_heads",
                    "multi_query_group_num",
                ],
            )
            .unwrap_or(heads)
            .max(1),
            head_dim: number(text, &["head_dim"]).unwrap_or_else(|| (hidden / heads).max(1)),
            hidden,
            window: number(
                text,
                &[
                    "sliding_window",
                    "sliding_window_size",
                    "attention_window_size",
                ],
            )
            .unwrap_or(0),
            rank: number(text, &["kv_lora_rank"]).unwrap_or(0),
            rope: number(text, &["qk_rope_head_dim"]).unwrap_or(0),
            global_kv: number(text, &["num_global_key_value_heads"]).unwrap_or(0),
            global_dim: number(text, &["global_head_dim"]).unwrap_or(0),
            swa_kv: number(text, &["swa_num_key_value_heads"]).unwrap_or(0),
            swa_dim: number(text, &["swa_head_dim"]).unwrap_or(0),
            index_dim: number(text, &["index_head_dim"]).unwrap_or(0),
            indexer_types: strings(&text["indexer_types"]),
            compress: ints(&text["compress_ratios"]).filter(|items| !items.is_empty()),
            kv_sources: ints(&text["kv_source_layer_ids"]),
            index_sources: ints(&text["index_source_layer_ids"]),
            sconv: number(text, &["sconv_kernel_size"]).unwrap_or(0),
            conv_cache: number(text, &["conv_L_cache"]).unwrap_or(0),
            spec: number(text, &["num_speculative_tokens"]).unwrap_or(0),
            keep_state_dtype: text.get("linear_attn_config").is_some(),
            ..Plan::default()
        };
        if let Some(items) = plan.compress.take() {
            plan.compress = Some(items.into_iter().take(layers as usize).collect());
        }
        plan.apply_linear(text);
        plan.apply_mamba(text);
        plan.apply_dsa(text);
        plan.kinds = layer_kinds(text, layers);
        let _ = root;
        Ok(plan)
    }

    /// linear_attn_config carries the head geometry for nested KDA hybrid models.
    fn apply_linear(&mut self, text: &Value) {
        let Some(config) = text
            .get("linear_attn_config")
            .and_then(|value| value.as_object())
        else {
            return;
        };
        let heads = config.get("num_heads").and_then(Value::as_u64).unwrap_or(0);
        let head_dim = config.get("head_dim").and_then(Value::as_u64).unwrap_or(0);
        let value_heads = number(text, &["linear_num_value_heads"]).unwrap_or(heads);
        let key_heads = number(text, &["linear_num_key_heads"]).unwrap_or(value_heads);
        self.linear = Some(Linear {
            value_heads,
            key_heads,
            key_dim: number(text, &["linear_key_head_dim"]).unwrap_or(head_dim),
            value_dim: number(text, &["linear_value_head_dim"]).unwrap_or(head_dim),
            conv_kernel: number(text, &["linear_conv_kernel_dim"])
                .or_else(|| config.get("short_conv_kernel_size").and_then(Value::as_u64))
                .unwrap_or(4),
            nested: true,
        });
        let fp32 = text["mamba_ssm_dtype"]
            .as_str()
            .map(|value| value == "float32")
            .unwrap_or(true);
        self.ssm_fp32 = self.ssm_fp32 || fp32;
    }

    fn apply_mamba(&mut self, text: &Value) {
        let state = number(text, &["mamba_d_state", "ssm_state_size", "state_size"]).unwrap_or(0);
        if self.linear.is_some() || state == 0 {
            return;
        }
        let heads = number(text, &["mamba_num_heads", "mamba_n_heads"]).unwrap_or(0);
        let head_dim = number(text, &["mamba_head_dim", "mamba_d_head"]).unwrap_or(0);
        let expand = number(text, &["mamba_expand", "expand"]).unwrap_or(2);
        let inner = heads
            .saturating_mul(head_dim)
            .max(expand.saturating_mul(self.hidden));
        self.mamba = Some(Mamba {
            state,
            inner,
            groups: number(text, &["n_groups", "mamba_n_groups"])
                .unwrap_or(1)
                .max(1),
            kernel: number(text, &["conv_kernel", "mamba_d_conv", "d_conv"])
                .unwrap_or(4)
                .max(1),
        });
        let model_type = text["model_type"]
            .as_str()
            .unwrap_or("")
            .to_ascii_lowercase();
        self.ssm_fp32 = self.ssm_fp32 || model_type == "nemotron_h";
    }

    /// dsa_config lists the sparse-attention layers; older checkpoints only set it there.
    fn apply_dsa(&mut self, text: &Value) {
        let Some(dsa) = text.get("dsa_config").and_then(|value| value.as_object()) else {
            return;
        };
        if self.index_dim == 0 {
            self.index_dim = dsa
                .get("index_head_dim")
                .and_then(Value::as_u64)
                .unwrap_or(0);
        }
        if self.indexer_types.is_none() {
            let indexed: Vec<u64> = dsa
                .get("dsa_layers")
                .and_then(|value| value.as_array())
                .map(|items| items.iter().filter_map(Value::as_u64).collect())
                .unwrap_or_default();
            self.indexer_types = Some(
                (0..self.layers)
                    .map(|index| {
                        if indexed.contains(&(index + 1)) {
                            "full".to_owned()
                        } else {
                            "none".to_owned()
                        }
                    })
                    .collect(),
            );
        }
    }
    fn shard(&self, tp: u64) -> Self {
        let mut sharded = self.clone();
        sharded.kv_heads = cdiv(self.kv_heads, tp).max(1);
        if self.global_kv > 0 {
            sharded.global_kv = cdiv(self.global_kv, tp).max(1);
        }
        if self.swa_kv > 0 {
            sharded.swa_kv = cdiv(self.swa_kv, tp).max(1);
        }
        if let Some(linear) = &self.linear {
            sharded.linear = Some(Linear {
                value_heads: cdiv(linear.value_heads, tp).max(1),
                key_heads: cdiv(linear.key_heads, tp).max(1),
                ..linear.clone()
            });
        }
        sharded
    }

    fn state(&self, dtype_bytes: u64) -> (u64, u64) {
        let precision = dtype_bytes.max(2);
        let ssm = if self.ssm_fp32 { 4 } else { precision };
        if let Some(linear) = &self.linear {
            let conv = 2u64
                .saturating_mul(linear.key_heads)
                .saturating_mul(linear.key_dim)
                .saturating_add(linear.value_heads.saturating_mul(linear.value_dim))
                .saturating_mul(
                    linear
                        .conv_kernel
                        .saturating_sub(1)
                        .saturating_add(self.spec),
                );
            let recurrent = linear
                .value_heads
                .saturating_mul(linear.key_dim)
                .saturating_mul(linear.value_dim);
            return (
                conv.saturating_mul(precision)
                    .saturating_add(recurrent.saturating_mul(ssm)),
                if linear.nested { 3 } else { 2 },
            );
        }
        if let Some(mamba) = &self.mamba {
            let conv = mamba
                .inner
                .saturating_add(
                    2u64.saturating_mul(mamba.groups)
                        .saturating_mul(mamba.state),
                )
                .saturating_mul(mamba.kernel.saturating_sub(1));
            return (
                conv.saturating_mul(precision)
                    .saturating_add(mamba.inner.saturating_mul(mamba.state).saturating_mul(ssm)),
                3,
            );
        }
        if self.conv_cache > 0 {
            return (
                self.hidden
                    .saturating_mul(self.conv_cache.saturating_sub(1))
                    .saturating_mul(precision),
                2,
            );
        }
        (0, 2)
    }

    fn short_conv(&self, dtype_bytes: u64, ranks: u64) -> u64 {
        if self.sconv < 2 {
            return 0;
        }
        let ranks = ranks.max(1);
        let heads = cdiv(self.kv_heads, ranks);
        let base = if self.swa_kv > 0 {
            self.swa_kv
        } else {
            self.kv_heads
        };
        let sliding_heads = cdiv(base, ranks);
        let width = heads.saturating_mul(self.head_dim);
        let sliding_width = sliding_heads.saturating_mul(if self.swa_dim > 0 {
            self.swa_dim
        } else {
            self.head_dim
        });
        self.layers
            .saturating_mul(self.sconv.saturating_sub(1))
            .saturating_mul(
                2u64.saturating_mul(width)
                    .saturating_add(2 * sliding_width)
                    .saturating_add(2 * self.hidden),
            )
            .saturating_mul(dtype_bytes.max(2))
            .saturating_mul(ranks)
    }

    fn index_width(&self) -> u64 {
        if self.index_dim == 0 {
            0
        } else {
            self.index_dim + cdiv(self.index_dim, 128) * 4
        }
    }

    fn compressed_width(&self, dtype: Kv) -> u64 {
        let dimension = if self.head_dim > 0 {
            self.head_dim
        } else if self.rank > 0 {
            self.rank + self.rope
        } else {
            (self.hidden / self.heads.max(1)).max(1)
        };
        if dtype.bytes() == 1 {
            dimension + self.rope + cdiv(cdiv(dimension.saturating_sub(self.rope), 64), 8) * 8
        } else {
            dimension.saturating_mul(dtype.bytes())
        }
    }

    fn compressed(&self, tokens: u64, batched: u64, dtype: Kv, full: bool) -> (u64, Kinds) {
        let ratios = self.compress.clone().unwrap_or_default();
        let window = if self.window > 0 { self.window } else { 128 };
        let sliding = if full {
            tokens
        } else {
            (window - 1 + 2 * batched).min(tokens)
        };
        let shared = self.kv_sources.is_some();
        let sources: Vec<usize> = match &self.kv_sources {
            Some(items) => items
                .iter()
                .filter(|index| (**index as usize) < ratios.len() && ratios[**index as usize] > 0)
                .map(|index| *index as usize)
                .collect(),
            None => ratios
                .iter()
                .enumerate()
                .filter(|(_, ratio)| **ratio > 1)
                .map(|(index, _)| index)
                .collect(),
        };
        let width = self.compressed_width(dtype);
        let dimension = self.compressed_width(Kv::BF16) / 2;
        let mut size = ratios.len() as u64 * cdiv(sliding, 32) * 32 * width;
        for index in sources {
            let ratio = ratios[index];
            if ratio == 0 {
                continue;
            }
            let compressed = cdiv(cdiv(tokens, ratio), BLOCK) * BLOCK;
            size = size.saturating_add(compressed.saturating_mul(width));
            let indexed = match &self.index_sources {
                Some(items) => items.contains(&(index as u64)),
                None => self.index_dim > 0 && (shared || ratio == 4),
            };
            if indexed {
                size = size.saturating_add(compressed.saturating_mul(self.index_width()));
            }
            if shared {
                continue;
            }
            let overlap = if ratio == 4 { 2 } else { 1 };
            let retained = if full {
                tokens
            } else {
                (overlap * ratio)
                    .saturating_sub(1)
                    .saturating_add(2 * batched)
                    .min(tokens)
            };
            let states = cdiv(retained, BLOCK) * BLOCK * 2 * overlap * 4;
            size = size.saturating_add(states.saturating_mul(dimension));
            if indexed {
                size = size.saturating_add(states.saturating_mul(self.index_dim));
            }
        }
        (
            size,
            Kinds {
                full: 0,
                sliding: ratios.len() as u64,
                state: 0,
                none: 0,
            },
        )
    }
    /// Cache bytes for one GPU. tokens is the context length, batch the concurrent sequences.
    #[cfg(test)]
    pub fn bytes(&self, tokens: u64, batch: u64, batched: u64, tp: u64, dtype: Kv) -> (u64, Kinds) {
        self.cache(&Query {
            tokens,
            batch,
            batched,
            tp,
            dtype,
            engine: Engine::Vllm,
            state_capacity: 0,
        })
    }

    /// Engine-aware cache size. SGLang keeps a dedicated state pool with spare slots.
    pub fn cache(&self, query: &Query) -> (u64, Kinds) {
        let Query {
            tokens,
            batch,
            batched,
            tp,
            dtype,
            engine,
            state_capacity,
        } = *query;
        let tp = tp.max(1);
        let kinds = Kinds::from_vec(&self.kinds);
        if engine == Engine::Sglang && self.linear.is_some() && kinds.state > 0 {
            let mut attention = self.clone();
            for kind in attention.kinds.iter_mut() {
                if *kind == Kind::State {
                    *kind = Kind::None;
                }
            }
            attention.linear = None;
            let (base, _) = attention.cache(&Query {
                state_capacity: 0,
                ..*query
            });
            let sharded = self.shard(tp);
            let (state_bytes, _) = sharded.state(dtype.bytes());
            let slots = if state_capacity == 0 {
                batch
            } else {
                state_capacity
            };
            return (
                base.saturating_add(
                    kinds
                        .state
                        .saturating_mul(state_bytes)
                        .saturating_mul(tp)
                        .saturating_mul(slots.saturating_add(1)),
                ),
                kinds,
            );
        }
        if tp > 1 && (kinds.state == 0 || self.linear.is_some()) {
            let sharded = self.shard(tp);
            let (size, counts) = sharded.cache(&Query {
                tp: 1,
                state_capacity,
                ..*query
            });
            return (size.saturating_mul(tp), counts);
        }
        if self.compress.is_some() {
            let (size, counts) = self.compressed(tokens, batched, dtype, false);
            return (size.saturating_mul(batch), counts);
        }
        let heads = self.heads.max(1);
        let cache_heads = self.kv_heads.max(1);
        let head_dim = if self.head_dim > 0 {
            self.head_dim
        } else {
            (self.hidden / heads).max(1)
        };
        let (width, full_width) = if self.rank > 0 {
            let width = if dtype == Kv::Fp8DsMla {
                self.rank + cdiv(self.rank, 128) * 4 + 2 * self.rope
            } else {
                self.rank + self.rope
            };
            (width, width)
        } else {
            let swa_heads = if self.swa_kv > 0 {
                self.swa_kv
            } else {
                cache_heads
            };
            let swa_dim = if self.swa_dim > 0 {
                self.swa_dim
            } else {
                head_dim
            };
            let global_heads = if self.global_kv > 0 {
                self.global_kv
            } else {
                cache_heads
            };
            let global_dim = if self.global_dim > 0 {
                self.global_dim
            } else {
                head_dim
            };
            (2 * swa_heads * swa_dim, 2 * global_heads * global_dim)
        };

        let indexed = match &self.indexer_types {
            Some(items) => items.iter().filter(|item| *item == "full").count() as u64,
            None => self.kinds.len() as u64,
        };
        let indexer = if self.index_dim > 0 {
            indexed
                .saturating_mul(cdiv(tokens, BLOCK))
                .saturating_mul(BLOCK)
                .saturating_mul(self.index_width())
                .saturating_mul(batch)
        } else {
            0
        };

        let window = if self.window > 0 { self.window } else { tokens };
        let sliding_tokens = (window - 1 + 2 * batched).min(tokens);
        let sliding_pages = cdiv(sliding_tokens, BLOCK) + u64::from(sliding_tokens < tokens);
        let dtype_bytes = dtype.bytes();
        let token = width.saturating_mul(dtype_bytes);
        let full_token = full_width.saturating_mul(dtype_bytes);

        if kinds.state == 0 {
            let size = kinds
                .full
                .saturating_mul(cdiv(tokens, BLOCK))
                .saturating_mul(full_token)
                .saturating_add(
                    kinds
                        .sliding
                        .saturating_mul(sliding_pages)
                        .saturating_mul(token),
                );
            return (
                size.saturating_mul(BLOCK)
                    .saturating_add(self.short_conv(dtype_bytes, 1))
                    .saturating_mul(batch)
                    .saturating_add(indexer),
                kinds,
            );
        }

        let state = self.state(if self.keep_state_dtype {
            2
        } else {
            dtype_bytes
        });
        if kinds.full + kinds.sliding == 0 {
            return (
                kinds
                    .state
                    .saturating_mul(state.1)
                    .saturating_mul(state.0)
                    .saturating_mul(batch)
                    .saturating_add(indexer),
                kinds,
            );
        }
        let alignment = if self.keep_state_dtype { 128 } else { BLOCK };
        let block = alignment.max(cdiv(cdiv(state.0, token.max(1)), alignment) * alignment);
        let group = [kinds.full, kinds.sliding, kinds.state]
            .into_iter()
            .filter(|value| *value > 0)
            .min()
            .unwrap_or(1);
        let mut size = cdiv(kinds.full, group)
            .saturating_mul(cdiv(tokens, block))
            .saturating_mul(full_token);
        size = size.saturating_add(
            cdiv(kinds.sliding, group)
                .saturating_mul(cdiv(sliding_tokens, block) + u64::from(sliding_tokens < tokens))
                .saturating_mul(token),
        );
        size = size.saturating_add(
            cdiv(kinds.state, group)
                .saturating_mul(state.1)
                .saturating_mul(token),
        );
        (
            group
                .saturating_mul(size)
                .saturating_mul(block)
                .saturating_mul(batch)
                .saturating_add(indexer),
            kinds,
        )
    }

    pub fn set_speculative(&mut self, tokens: u64) {
        self.spec = tokens;
    }

    pub fn uses_compressed(&self) -> bool {
        self.compress.is_some()
    }

    pub fn kinds(&self) -> Kinds {
        Kinds::from_vec(&self.kinds)
    }
}
fn layer_kinds(text: &Value, layers: u64) -> Vec<Kind> {
    let listed = text
        .get("layer_types")
        .and_then(strings)
        .or_else(|| text.get("layers_block_type").and_then(strings));
    let mut kinds: Vec<Kind> = if let Some(items) = listed.filter(|items| !items.is_empty()) {
        items
            .iter()
            .take(layers as usize)
            .map(|item| kind_of(item))
            .collect()
    } else if let Some(local) = ints(&text["local_layer_ids"]) {
        let valid = local.iter().all(|index| *index < layers);
        (0..layers)
            .map(|index| {
                if valid && local.contains(&index) {
                    Kind::Sliding
                } else {
                    Kind::Full
                }
            })
            .collect()
    } else if let Some(pattern) =
        number(text, &["sliding_window_pattern"]).filter(|value| *value > 0)
    {
        (0..layers)
            .map(|index| {
                if (index + 1).is_multiple_of(pattern) {
                    Kind::Full
                } else {
                    Kind::Sliding
                }
            })
            .collect()
    } else if let Some(pattern) = text["hybrid_override_pattern"]
        .as_str()
        .filter(|value| !value.is_empty())
    {
        pattern
            .chars()
            .take(layers as usize)
            .map(|ch| match ch {
                '*' => Kind::Full,
                'M' => Kind::State,
                _ => Kind::None,
            })
            .collect()
    } else {
        Vec::new()
    };
    while kinds.len() < layers as usize {
        kinds.push(Kind::Full);
    }

    let modes = text
        .get("kv_sharing_modes")
        .and_then(strings)
        .or_else(|| {
            text.get("kv_source_layers").and_then(ints).map(|sources| {
                sources
                    .iter()
                    .enumerate()
                    .map(|(index, source)| {
                        if *source as usize == index {
                            "own".to_owned()
                        } else {
                            "reuse".to_owned()
                        }
                    })
                    .collect()
            })
        })
        .unwrap_or_default();
    let shared = number(text, &["num_kv_shared_layers"]).unwrap_or(0);
    for (index, kind) in kinds.iter_mut().enumerate() {
        let reused = modes
            .get(index)
            .map(|mode| mode == "reuse" || mode == "reuse_but_indexer")
            .unwrap_or(false);
        let tail = shared > 0 && (index as u64) >= layers.saturating_sub(shared);
        if reused || tail {
            *kind = Kind::None;
        }
    }
    kinds
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_kda_state_matches_reference() {
        let text = json!({
            "num_hidden_layers": 4,
            "num_attention_heads": 8,
            "num_key_value_heads": 2,
            "hidden_size": 64,
            "head_dim": 8,
            "layer_types": ["linear_attention", "full_attention", "linear_attention", "full_attention"],
            "linear_attn_config": {"num_heads": 4, "head_dim": 16, "short_conv_kernel_size": 4},
            "mamba_ssm_dtype": "float32"
        });
        let plan = Plan::from_config(&text, &text).unwrap();
        let (bytes, pages) = plan.state(2);
        assert_eq!(bytes, 3 * 4 * 16 * 3 * 2 + 4 * 16 * 16 * 4);
        assert_eq!(pages, 3);
    }

    #[test]
    fn layer_kinds_covers_every_source() {
        let listed =
            json!({"layer_types": ["sliding_attention", "full_attention", "linear_attention"]});
        assert_eq!(
            layer_kinds(&listed, 3),
            vec![Kind::Sliding, Kind::Full, Kind::State]
        );
        let pattern = json!({"sliding_window_pattern": 4});
        let kinds = layer_kinds(&pattern, 8);
        assert_eq!(kinds.iter().filter(|kind| **kind == Kind::Full).count(), 2);
        let hybrid = json!({"hybrid_override_pattern": "M*M-"});
        assert_eq!(
            layer_kinds(&hybrid, 4),
            vec![Kind::State, Kind::Full, Kind::State, Kind::None]
        );
        let shared = json!({
            "num_hidden_layers": 4,
            "layer_types": ["full_attention", "full_attention", "full_attention", "full_attention"],
            "num_kv_shared_layers": 2
        });
        let kinds = layer_kinds(&shared, 4);
        assert_eq!(kinds.iter().filter(|kind| **kind == Kind::None).count(), 2);
    }

    #[test]
    fn plain_gqa_cache_is_block_aligned() {
        let text = json!({
            "num_hidden_layers": 2,
            "num_attention_heads": 4,
            "num_key_value_heads": 2,
            "hidden_size": 32,
            "head_dim": 8
        });
        let plan = Plan::from_config(&text, &text).unwrap();
        let (bytes, kinds) = plan.bytes(64, 1, 8192, 1, Kv::BF16);
        assert_eq!(bytes, 64 * 128);
        assert_eq!(kinds.full, 2);
    }

    #[test]
    fn tensor_parallel_shards_kv_heads() {
        let text = json!({
            "num_hidden_layers": 2,
            "num_attention_heads": 8,
            "num_key_value_heads": 4,
            "hidden_size": 64,
            "head_dim": 8
        });
        let plan = Plan::from_config(&text, &text).unwrap();
        let (single, _) = plan.bytes(256, 1, 8192, 1, Kv::BF16);
        let (quad, _) = plan.bytes(256, 1, 8192, 4, Kv::BF16);
        assert_eq!(quad, single);
    }

    #[test]
    fn shared_compressed_cache_matches_reference() {
        let text = json!({
            "num_hidden_layers": 4,
            "num_attention_heads": 8,
            "num_key_value_heads": 1,
            "hidden_size": 64,
            "head_dim": 512,
            "qk_rope_head_dim": 64,
            "sliding_window": 128,
            "compress_ratios": [0, 2, 1, 0],
            "kv_source_layer_ids": [1, 2],
            "index_source_layer_ids": [1, 2],
            "index_head_dim": 128
        });
        let plan = Plan::from_config(&text, &text).unwrap();
        let (bytes, kinds) = plan.bytes(4096, 1, 1024, 1, Kv::F8);
        let sliding = 4 * 2176 * 584;
        let per_token = ((584 + 132) as f64) * 1.5;
        assert_eq!(bytes, sliding + (per_token * 4096.0) as u64);
        // Upstream reports every compressed layer under the sliding counter.
        assert_eq!(kinds.sliding, 4);
    }

    #[test]
    fn unshared_compressed_cache_matches_reference() {
        let text = json!({
            "num_hidden_layers": 3,
            "num_attention_heads": 8,
            "num_key_value_heads": 1,
            "hidden_size": 64,
            "head_dim": 512,
            "qk_rope_head_dim": 64,
            "index_head_dim": 128,
            "sliding_window": 128,
            "compress_ratios": [4, 128, 0, 128]
        });
        let plan = Plan::from_config(&text, &text).unwrap();
        let (bytes, kinds) = plan.bytes(32768, 3, 32, 1, Kv::F8);
        assert_eq!(bytes, 7_956_992 * 3);
        assert_eq!(kinds.sliding, 3);
        assert_eq!(kinds.state, 0);
    }

    #[test]
    fn sliding_window_counts_live_tokens_only() {
        let text = json!({
            "num_hidden_layers": 4,
            "num_attention_heads": 8,
            "num_key_value_heads": 8,
            "hidden_size": 64,
            "head_dim": 8,
            "sliding_window": 1024,
            "layer_types": ["sliding_attention", "sliding_attention", "sliding_attention", "full_attention"]
        });
        let plan = Plan::from_config(&text, &text).unwrap();
        let (bytes, kinds) = plan.bytes(32768, 1, 8192, 1, Kv::BF16);
        assert_eq!(kinds.sliding, 3);
        assert_eq!(kinds.full, 1);
        let per_token = 2 * 8 * 8 * 2;
        let full = 32768u64.div_ceil(16) * 16 * per_token;
        // Live sliding tokens plus one extra page when the window is shorter than the context.
        let pages = (1024 - 1 + 2 * 8192u64).div_ceil(16) + 1;
        let sliding = 3 * pages * 16 * per_token;
        assert_eq!(bytes, full + sliding);
    }
}
