//! ONNX weight and KV-cache estimation over HTTP Range.
//! The file layout follows the public hf-mem project (MIT); only metadata is read.
use super::*;

const SMALL_FILE: u64 = 16 * 1024 * 1024;
const PARTS: &[&str] = &[
    "embed_tokens",
    "vision_encoder",
    "audio_encoder",
    "speech_encoder",
    "encoder_model",
];
const DECODERS: &[&str] = &["decoder_model", "decoder_with_past_model"];
const VARIANTS: &[&str] = &[
    "q4f16",
    "quantized",
    "fp16",
    "uint8",
    "int8",
    "bnb4",
    "q8",
    "q4",
];
const TYPES: &[(u64, &str, u64)] = &[
    (1, "F32", 32),
    (2, "U8", 8),
    (3, "I8", 8),
    (4, "U16", 16),
    (5, "I16", 16),
    (6, "I32", 32),
    (7, "I64", 64),
    (9, "BOOL", 8),
    (10, "F16", 16),
    (11, "F64", 64),
    (12, "U32", 32),
    (13, "U64", 64),
    (16, "BF16", 16),
    (17, "F8_E4M3", 8),
    (18, "F8_E4M3", 8),
    (19, "F8_E5M2", 8),
    (20, "F8_E5M2", 8),
    (21, "U4", 4),
    (22, "I4", 4),
    (23, "F4", 4),
];

#[derive(Clone)]
pub struct Group {
    pub label: String,
    pub files: Vec<String>,
    pub bytes: u64,
}

fn split_variant(name: &str) -> (&str, &str) {
    for variant in VARIANTS {
        if let Some(base) = name.strip_suffix(&format!("_{variant}")) {
            return (base, variant);
        }
    }
    (name, "")
}

fn external_data(file: &str, files: &[(String, u64)]) -> Vec<(String, u64)> {
    let Some(stem) = file.strip_suffix(".onnx") else {
        return Vec::new();
    };
    files
        .iter()
        .filter(|(name, _)| {
            let Some(rest) = name.strip_prefix(stem) else {
                return false;
            };
            let rest = rest.trim_start_matches(['.', '_']);
            rest == "data"
                || rest == "onnx_data"
                || rest
                    .strip_prefix("data_")
                    .is_some_and(|suffix| suffix.chars().all(|ch| ch.is_ascii_digit()))
                || rest
                    .strip_prefix("onnx_data_")
                    .is_some_and(|suffix| suffix.chars().all(|ch| ch.is_ascii_digit()))
        })
        .cloned()
        .collect()
}

fn group_bytes(files: &[String], all: &[(String, u64)]) -> u64 {
    let mut total = 0u64;
    for file in files {
        if let Some((_, size)) = all.iter().find(|(name, _)| name == file) {
            total = total.saturating_add(*size);
        }
        for (_, size) in external_data(file, all) {
            total = total.saturating_add(size);
        }
    }
    total
}

type Bucket = ((String, String), Vec<(String, String)>);

pub fn groups(files: &[(String, u64)]) -> Vec<Group> {
    let mut buckets: Vec<Bucket> = Vec::new();
    for (path, size) in files {
        if !path.ends_with(".onnx") || *size < 8 {
            continue;
        }
        let (dir, name) = match path.rsplit_once('/') {
            Some((dir, name)) => (dir.to_owned(), name),
            None => (String::new(), path.as_str()),
        };
        let stem = name.strip_suffix(".onnx").unwrap_or(name);
        let (base, variant) = split_variant(stem);
        let key = (dir.clone(), variant.to_owned());
        let entry = (base.to_owned(), path.clone());
        match buckets.iter_mut().find(|(existing, _)| *existing == key) {
            Some((_, items)) => items.push(entry),
            None => buckets.push((key, vec![entry])),
        }
    }

    let mut groups: Vec<Group> = Vec::new();
    for ((dir, variant), items) in buckets {
        let known = |base: &str| {
            PARTS.contains(&base) || DECODERS.contains(&base) || base == "decoder_model_merged"
        };
        for (base, path) in items.iter().filter(|(base, _)| !known(base)) {
            let _ = base;
            groups.push(Group {
                label: path.clone(),
                files: vec![path.clone()],
                bytes: group_bytes(std::slice::from_ref(path), files),
            });
        }
        let mut loaded: Vec<(String, String)> = Vec::new();
        let merged = items
            .iter()
            .find(|(base, _)| base == "decoder_model_merged");
        if let Some(entry) = merged {
            loaded.push(entry.clone());
        } else {
            for part in PARTS.iter().chain(DECODERS.iter()) {
                if let Some(entry) = items.iter().find(|(base, _)| base == part) {
                    loaded.push(entry.clone());
                }
            }
        }
        if loaded.is_empty() {
            continue;
        }
        let names: Vec<String> = loaded.iter().map(|(_, path)| path.clone()).collect();
        let label = if names.len() == 1 {
            names[0].clone()
        } else {
            let parts: Vec<&str> = loaded.iter().map(|(base, _)| base.as_str()).collect();
            let joined = parts.join("+");
            if dir.is_empty() {
                if variant.is_empty() {
                    joined
                } else {
                    format!("{joined}_{variant}")
                }
            } else if variant.is_empty() {
                format!("{dir}/{joined}")
            } else {
                format!("{dir}/{joined}_{variant}")
            }
        };
        groups.push(Group {
            label,
            bytes: group_bytes(&names, files),
            files: names,
        });
    }
    groups.sort_by_key(|group| group.bytes);
    groups
}

pub fn select(files: &[(String, u64)]) -> Result<Vec<String>, String> {
    let groups = groups(files);
    if groups.is_empty() {
        return Err("仓库中没有 ONNX 权重".into());
    }
    if groups.len() > 1 {
        return Err(format!(
            "仓库包含多个 ONNX 文件组（{} 个），请先在“权重文件”中选择一组",
            groups.len()
        ));
    }
    Ok(groups.into_iter().next().unwrap().files)
}

#[derive(Default)]
pub(super) struct Graph {
    pub(super) weights: Weights,
    pub(super) cache: Vec<Cache>,
    packed: BTreeMap<String, u64>,
    pub(super) tensors: usize,
}

pub(super) struct Cache {
    dtype: String,
    bytes: u64,
    symbolic: u64,
    encoder: bool,
}

struct Field {
    number: u64,
    wire: u8,
    value: u64,
    start: usize,
    end: usize,
}

fn type_info(dtype: u64) -> (&'static str, u64) {
    TYPES
        .iter()
        .find(|(id, _, _)| *id == dtype)
        .map(|(_, label, bits)| (*label, *bits))
        .unwrap_or(("UNKNOWN", 8))
}

fn varint(data: &[u8], pos: &mut usize) -> Result<u64, String> {
    let mut value = 0u64;
    for shift in (0..70).step_by(7) {
        let byte = *data.get(*pos).ok_or("ONNX 文件被截断")?;
        *pos += 1;
        if shift == 63 && byte > 1 {
            return Err("ONNX varint 超出范围".into());
        }
        value |= u64::from(byte & 0x7f) << shift;
        if byte < 0x80 {
            return Ok(value);
        }
    }
    Err("ONNX varint 过长".into())
}

fn fields(data: &[u8], start: usize, end: usize) -> Result<Vec<Field>, String> {
    if start > end || end > data.len() {
        return Err("ONNX 字段区间无效".into());
    }
    let mut result = Vec::new();
    let mut pos = start;
    while pos < end {
        let tag = varint(data, &mut pos)?;
        let number = tag >> 3;
        let wire = (tag & 7) as u8;
        if number == 0 {
            return Err("ONNX 字段编号无效".into());
        }
        if result.len() > 1_000_000 {
            return Err("ONNX 字段过多".into());
        }
        let field = match wire {
            0 => {
                let value = varint(data, &mut pos)?;
                Field {
                    number,
                    wire,
                    value,
                    start: pos,
                    end: pos,
                }
            }
            1 => {
                if pos + 8 > end {
                    return Err("ONNX 文件被截断".into());
                }
                let field = Field {
                    number,
                    wire,
                    value: 0,
                    start: pos,
                    end: pos + 8,
                };
                pos += 8;
                field
            }
            2 => {
                let length = varint(data, &mut pos)?;
                let length = usize::try_from(length).map_err(|_| "ONNX 字段过长")?;
                let field_end = pos
                    .checked_add(length)
                    .filter(|value| *value <= end)
                    .ok_or("ONNX 字段超出文件范围")?;
                let field = Field {
                    number,
                    wire,
                    value: length as u64,
                    start: pos,
                    end: field_end,
                };
                pos = field_end;
                field
            }
            5 => {
                if pos + 4 > end {
                    return Err("ONNX 文件被截断".into());
                }
                let field = Field {
                    number,
                    wire,
                    value: 0,
                    start: pos,
                    end: pos + 4,
                };
                pos += 4;
                field
            }
            _ => return Err("ONNX wire type 无效".into()),
        };
        result.push(field);
    }
    if pos != end {
        return Err("ONNX 字段长度不一致".into());
    }
    Ok(result)
}

fn string_at(data: &[u8], field: &Field) -> String {
    String::from_utf8_lossy(&data[field.start..field.end]).into_owned()
}

fn packed_varints(data: &[u8], field: &Field) -> Result<Vec<u64>, String> {
    let mut pos = field.start;
    let mut values = Vec::new();
    while pos < field.end {
        values.push(varint(data, &mut pos)?);
        if values.len() > 1_000_000 {
            return Err("ONNX 维度过多".into());
        }
    }
    Ok(values)
}

fn cache_name(name: &str) -> bool {
    let name = name.strip_prefix("input.").unwrap_or(name);
    name.starts_with("past_") || name.starts_with("cache.") || name.starts_with("cache_params.")
}

fn parse_tensor(data: &[u8], start: usize, end: usize, graph: &mut Graph) -> Result<(), String> {
    let mut dims: Vec<u64> = Vec::new();
    let mut dtype = 0u64;
    let mut name = String::new();
    for field in fields(data, start, end)? {
        match field.number {
            1 => match field.wire {
                0 => dims.push(field.value),
                2 => dims.extend(packed_varints(data, &field)?),
                _ => {}
            },
            2 if field.wire == 0 => dtype = field.value,
            8 if field.wire == 2 => name = string_at(data, &field),
            _ => {}
        }
    }
    let elements = dims
        .iter()
        .try_fold(1u64, |total, dim| total.checked_mul(*dim))
        .ok_or("ONNX 张量元素数量超出范围")?;
    let (label, bits) = type_info(dtype);
    let factor = graph.packed.get(&name).copied().unwrap_or(1);
    let params = elements.saturating_mul(factor);
    let bytes = ((u128::from(elements) * u128::from(bits)).div_ceil(8)) as u64;
    graph.weights.add(label, params, bytes);
    graph.tensors += 1;
    Ok(())
}

fn parse_attribute_bits(data: &[u8], field: &Field) -> Result<Option<u64>, String> {
    let mut name = String::new();
    let mut bits = None;
    for item in fields(data, field.start, field.end)? {
        match item.number {
            1 if item.wire == 2 => name = string_at(data, &item),
            3 if item.wire == 0 => bits = Some(item.value),
            _ => {}
        }
    }
    Ok(if name == "bits" { bits } else { None })
}

fn parse_node(data: &[u8], start: usize, end: usize, graph: &mut Graph) -> Result<(), String> {
    let mut inputs: Vec<String> = Vec::new();
    let mut op = String::new();
    let mut bits: Option<u64> = None;
    for field in fields(data, start, end)? {
        match field.number {
            1 if field.wire == 2 => inputs.push(string_at(data, &field)),
            4 if field.wire == 2 => op = string_at(data, &field),
            5 if field.wire == 2 => {
                if let Some(value) = parse_attribute_bits(data, &field)? {
                    bits = Some(value);
                }
            }
            _ => {}
        }
    }
    let index = match op.as_str() {
        "MatMulNBits" => 1usize,
        "GatherBlockQuantized" => 0usize,
        _ => return Ok(()),
    };
    let Some(bits) = bits.filter(|value| *value > 0 && *value < 8) else {
        return Ok(());
    };
    if let Some(name) = inputs.get(index) {
        graph.packed.insert(name.clone(), 8 / bits);
    }
    Ok(())
}

fn dim_value(data: &[u8], field: &Field) -> Result<(Option<u64>, bool), String> {
    let mut value = None;
    let mut symbolic = false;
    for item in fields(data, field.start, field.end)? {
        match item.number {
            1 if item.wire == 0 => value = Some(item.value),
            2 if item.wire == 2 => symbolic = true,
            _ => {}
        }
    }
    Ok((value, symbolic))
}

fn parse_input(data: &[u8], start: usize, end: usize, graph: &mut Graph) -> Result<(), String> {
    let mut name = String::new();
    let mut elem_type = 0u64;
    let mut dims: Vec<Option<u64>> = Vec::new();
    for field in fields(data, start, end)? {
        match field.number {
            1 if field.wire == 2 => name = string_at(data, &field),
            2 if field.wire == 2 => {
                for type_field in fields(data, field.start, field.end)? {
                    if type_field.number != 1 || type_field.wire != 2 {
                        continue;
                    }
                    for tensor_field in fields(data, type_field.start, type_field.end)? {
                        match tensor_field.number {
                            1 if tensor_field.wire == 0 => elem_type = tensor_field.value,
                            2 if tensor_field.wire == 2 => {
                                for shape_field in
                                    fields(data, tensor_field.start, tensor_field.end)?
                                {
                                    if shape_field.number != 1 || shape_field.wire != 2 {
                                        continue;
                                    }
                                    dims.push(dim_value(data, &shape_field)?.0);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            _ => {}
        }
    }
    if !cache_name(&name) || dims.is_empty() {
        return Ok(());
    }
    let (label, bits) = type_info(elem_type);
    let static_elements = dims
        .iter()
        .flatten()
        .try_fold(1u64, |total, dim| total.checked_mul(*dim))
        .ok_or("ONNX 缓存维度超出范围")?;
    let symbolic = dims.iter().filter(|dim| dim.is_none()).count() as u64;
    graph.cache.push(Cache {
        dtype: label.to_owned(),
        bytes: static_elements.saturating_mul(bits) / 8,
        symbolic,
        encoder: name.contains(".encoder.") || name.contains(".cross_attention_cache."),
    });
    Ok(())
}

pub(super) fn parse_model(data: &[u8]) -> Result<Graph, String> {
    let top = fields(data, 0, data.len())?;
    let graph_field = top
        .iter()
        .find(|field| field.number == 7 && field.wire == 2)
        .ok_or("不是有效的 ONNX 模型")?;
    let mut graph = Graph::default();
    let graph_fields = fields(data, graph_field.start, graph_field.end)?;
    for field in &graph_fields {
        if field.number == 1 && field.wire == 2 {
            parse_node(data, field.start, field.end, &mut graph)?;
        }
    }
    for field in &graph_fields {
        if field.number == 5 && field.wire == 2 {
            parse_tensor(data, field.start, field.end, &mut graph)?;
        }
    }
    for field in &graph_fields {
        if field.number == 11 && field.wire == 2 {
            parse_input(data, field.start, field.end, &mut graph)?;
        }
    }
    Ok(graph)
}

pub(super) fn kv_bytes(cache: &[Cache], tokens: u64, batch: u64) -> (u64, String) {
    let per_token: u64 = cache
        .iter()
        .filter(|entry| entry.symbolic >= 2 && !entry.encoder)
        .map(|entry| entry.bytes)
        .sum();
    let fixed: u64 = cache
        .iter()
        .filter(|entry| entry.encoder || entry.symbolic < 2)
        .map(|entry| {
            entry
                .bytes
                .saturating_mul(if entry.encoder || entry.symbolic >= 2 {
                    tokens
                } else {
                    1
                })
        })
        .sum();
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for entry in cache {
        *counts.entry(entry.dtype.as_str()).or_default() += 1;
    }
    let dtype = counts
        .into_iter()
        .max_by_key(|(_, count)| *count)
        .map(|(dtype, _)| dtype.to_owned())
        .unwrap_or_else(|| "F32".into());
    (
        per_token
            .saturating_mul(tokens)
            .saturating_add(fixed)
            .saturating_mul(batch),
        dtype,
    )
}

pub async fn estimate(
    meta_cache: &super::super::meta_cache::MetaCache,
    ctx: &Ctx,
    chosen: &[(String, u64)],
    files: &[(String, u64)],
) -> Result<Value, String> {
    let client = client(false)?;
    let mut weights = Weights::default();
    let mut cache: Vec<Cache> = Vec::new();
    let mut tensors = 0usize;
    let mut large = false;
    for (name, size) in chosen {
        if *size > SMALL_FILE {
            large = true;
            let mut total = *size;
            for (_, data_size) in external_data(name, files) {
                total = total.saturating_add(data_size);
            }
            weights.bytes = weights.bytes.saturating_add(total);
            continue;
        }
        let url = hubs::download_url(&ctx.source, &ctx.repository, &ctx.revision, name)?;
        let data = read_range(&client, &url, 0, size - 1, name).await?;
        let graph = parse_model(&data).map_err(|error| format!("{name}：{error}"))?;
        weights.merge(&graph.weights);
        cache.extend(graph.cache);
        tensors += graph.tensors;
    }
    if weights.bytes == 0 {
        return Err("ONNX 文件没有可读取的权重".into());
    }

    let config = fetch_json(
        meta_cache,
        &ctx.source,
        &ctx.repository,
        &ctx.revision,
        "config.json",
    )
    .await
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
    let mut warnings: Vec<String> = Vec::new();
    let mut tokens = if ctx.requested_context > 0 {
        ctx.requested_context
    } else if let Some(declared) = declared {
        declared
    } else {
        if !cache.is_empty() {
            warnings.push("未提供上下文长度，KV 缓存按 2048 tokens 估算。".into());
        }
        2048
    };
    if let Some(declared) = declared {
        if tokens > declared {
            warnings.push(format!("上下文超过模型声明上限，已按 {declared} 计算。"));
            tokens = declared;
        }
    }
    if ctx.weight_dtype != "auto" {
        warnings.push("ONNX 不支持权重精度转换，已忽略权重精度设置。".into());
    }
    if large {
        warnings.push(
            "ONNX 文件大于 16 MiB，未解析计算图：权重按 .onnx 与外部数据文件大小统计，参数与量化未知。".into(),
        );
    }
    let (kv_bytes, kv_dtype) = if cache.is_empty() {
        if !large {
            warnings.push("未检测到 KV 缓存输入；仅统计权重，未计推理运行时开销。".into());
        }
        (0, "F32".to_owned())
    } else {
        let (bytes, dtype) = kv_bytes(&cache, tokens, ctx.batch);
        warnings.push(
            "ONNX 未估算推理运行时开销；推荐显存仅按权重与 KV 的 90% 利用率计算，实际更高。".into(),
        );
        (bytes, dtype)
    };
    let quantization = weights
        .dtypes
        .iter()
        .max_by_key(|(_, entry)| entry.bytes)
        .map(|(dtype, _)| dtype.clone());
    let total = weights.bytes.saturating_add(kv_bytes);
    let recommended = ((total as f64) / UTILIZATION).ceil() as u64;
    let gpu_bytes = ctx.gpu_gib.map(|value| (value * GIB) as u64);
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
    let architecture = chosen
        .first()
        .map(|(name, _)| name.clone())
        .unwrap_or_default();
    Ok(json!({
        "source": ctx.source,
        "repository": ctx.repository,
        "revision": ctx.revision,
        "format": "onnx",
        "quantization": quantization,
        "modelType": "onnx",
        "architecture": architecture,
        "generative": !cache.is_empty(),
        "parameters": weights.params,
        "tensors": tensors,
        "contextLength": tokens,
        "batchSize": ctx.batch,
        "weightDtype": "auto",
        "weights": {"bytes": weights.bytes, "parameters": weights.params, "dtypes": dtypes},
        "kvCache": {
            "bytes": kv_bytes,
            "dtype": kv_dtype,
            "tokens": tokens,
            "batchSize": ctx.batch,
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
            "权重按 ONNX initializer 的维度与元素类型统计，外部数据文件按文件大小计入。",
            "小文件解析计算图；超过 16 MiB 的文件只统计文件大小，参数与量化未知。",
            "ONNX 不计算 vLLM 运行时开销；ONNX Runtime 的实际占用取决于执行提供程序与图优化。"
        ]
    }))
}
#[cfg(test)]
mod tests {
    use super::*;

    fn varint(mut value: u64) -> Vec<u8> {
        let mut bytes = Vec::new();
        loop {
            let mut byte = (value & 0x7f) as u8;
            value >>= 7;
            if value != 0 {
                byte |= 0x80;
            }
            bytes.push(byte);
            if value == 0 {
                return bytes;
            }
        }
    }

    fn number_field(number: u64, value: u64) -> Vec<u8> {
        let mut bytes = varint(number << 3);
        bytes.extend(varint(value));
        bytes
    }

    fn bytes_field(number: u64, payload: &[u8]) -> Vec<u8> {
        let mut bytes = varint((number << 3) | 2);
        bytes.extend(varint(payload.len() as u64));
        bytes.extend_from_slice(payload);
        bytes
    }

    fn message(fields: Vec<Vec<u8>>) -> Vec<u8> {
        fields.into_iter().flatten().collect()
    }

    fn sample_model() -> Vec<u8> {
        let tensor = message(vec![
            number_field(1, 1),
            number_field(1, 2),
            number_field(1, 3),
            number_field(2, 10),
            bytes_field(8, b"w"),
        ]);
        let shape = message(vec![
            bytes_field(1, &number_field(1, 1)),
            bytes_field(1, &bytes_field(2, b"batch")),
            bytes_field(1, &bytes_field(2, b"seq")),
        ]);
        let tensor_type = message(vec![number_field(1, 10), bytes_field(2, &shape)]);
        let type_proto = bytes_field(1, &tensor_type);
        let input = message(vec![
            bytes_field(1, b"past_key_values.0.key"),
            bytes_field(2, &type_proto),
        ]);
        let graph = message(vec![bytes_field(5, &tensor), bytes_field(11, &input)]);
        bytes_field(7, &graph)
    }

    #[test]
    fn groups_onnx_parts_and_external_data() {
        let files = vec![
            ("model.onnx".to_string(), 100),
            ("model.onnx_data".to_string(), 500),
            ("model_fp16.onnx".to_string(), 80),
            ("encoder_model.onnx".to_string(), 10),
            ("decoder_model.onnx".to_string(), 10),
            ("decoder_with_past_model.onnx".to_string(), 10),
        ];
        let groups = groups(&files);
        assert_eq!(groups.len(), 3);
        let model = groups
            .iter()
            .find(|group| group.label == "model.onnx")
            .unwrap();
        assert_eq!(model.files, vec!["model.onnx"]);
        assert_eq!(model.bytes, 600);
        let combined = groups.iter().find(|group| group.files.len() == 3).unwrap();
        assert_eq!(combined.files.len(), 3);
        assert_eq!(combined.bytes, 30);
        assert!(groups.iter().any(|group| group.label == "model_fp16.onnx"));
        assert!(select(&files).is_err());
        assert_eq!(
            select(&[("only.onnx".to_string(), 100)]).unwrap(),
            vec!["only.onnx"]
        );
    }

    #[test]
    fn parses_initializers_and_cache_inputs() {
        let graph = parse_model(&sample_model()).unwrap();
        assert_eq!(graph.tensors, 1);
        assert_eq!(graph.weights.params, 6);
        assert_eq!(graph.weights.bytes, 12);
        assert_eq!(graph.cache.len(), 1);
        assert_eq!(graph.cache[0].dtype, "F16");
        assert_eq!(graph.cache[0].bytes, 2);
        assert_eq!(graph.cache[0].symbolic, 2);
        assert!(!graph.cache[0].encoder);
        let (bytes, dtype) = kv_bytes(&graph.cache, 100, 2);
        assert_eq!(bytes, 400);
        assert_eq!(dtype, "F16");
    }

    #[test]
    fn packed_quantized_weights_expand_parameters() {
        let mut graph = Graph::default();
        graph.packed.insert("w".into(), 2);
        let tensor = message(vec![
            number_field(1, 1),
            number_field(1, 2),
            number_field(1, 2),
            number_field(2, 2),
            bytes_field(8, b"w"),
        ]);
        parse_tensor(&tensor, 0, tensor.len(), &mut graph).unwrap();
        assert_eq!(graph.weights.params, 8);
        assert_eq!(graph.weights.bytes, 4);
        assert_eq!(graph.weights.dtypes["U8"].bytes, 4);
    }
}
