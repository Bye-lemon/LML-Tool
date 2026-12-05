//! Diffusers pipeline estimation: component weights plus a stage-based activation model.
//! The model is deliberately explicit: weights are exact, runtime is an engineering estimate.
use super::*;

const RUNTIME_RESERVE: u64 = 3 * 1024 * 1024 * 1024 / 2; // 1.5 GiB
const VAE_SCALE: u64 = 8;

struct Component {
    name: String,
    class: String,
    bytes: u64,
}

fn component_files<'a>(files: &'a [(String, u64)], name: &str) -> Vec<&'a (String, u64)> {
    let prefix = format!("{name}/");
    files
        .iter()
        .filter(|(path, size)| {
            path.starts_with(&prefix)
                && path.ends_with(".safetensors")
                && !path.ends_with(".index.json")
                && *size >= 8
        })
        .collect()
}

fn class_of(value: &Value) -> Option<String> {
    let pair = value.as_array()?;
    let class = pair.get(1)?.as_str()?;
    if class.is_empty() {
        None
    } else {
        Some(class.to_owned())
    }
}

fn number_array(value: &Value, key: &str) -> Vec<u64> {
    value[key]
        .as_array()
        .map(|items| items.iter().filter_map(Value::as_u64).collect())
        .unwrap_or_default()
}

fn number(value: &Value, key: &str) -> Option<u64> {
    value[key].as_u64().or_else(|| {
        value[key]
            .as_f64()
            .filter(|value| *value >= 0.0 && value.fract() == 0.0)
            .map(|value| value as u64)
    })
}

async fn component_weights(
    ctx: &Ctx,
    paths: &[&(String, u64)],
) -> Result<(Weights, usize), String> {
    let client = client(false)?;
    let mut weights = Weights::default();
    let mut tensors = 0usize;
    for (name, size) in paths {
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
        weights.merge(&part);
        tensors += count;
    }
    Ok((weights, tensors))
}

fn dtype_bytes(weights: &Weights) -> u64 {
    weights
        .dtypes
        .iter()
        .filter(|(dtype, _)| float_bytes(dtype).is_some())
        .max_by_key(|(_, entry)| entry.bytes)
        .and_then(|(dtype, _)| float_bytes(dtype))
        .unwrap_or(2)
}

fn text_peak(configs: &[Value], batch: u64, bytes: u64) -> u64 {
    configs
        .iter()
        .map(|config| {
            let tokens = number(config, "max_position_embeddings")
                .or_else(|| number(config, "n_positions"))
                .or_else(|| number(config, "max_seq_len"))
                .unwrap_or(77)
                .clamp(8, 8192);
            let hidden = number(config, "hidden_size")
                .or_else(|| number(config, "d_model"))
                .unwrap_or(768);
            batch
                .saturating_mul(tokens)
                .saturating_mul(hidden)
                .saturating_mul(bytes)
                .saturating_mul(4)
        })
        .max()
        .unwrap_or(0)
}

fn unet_peak(config: &Value, image: u64, batch: u64, bytes: u64) -> u64 {
    if config.is_null() {
        return 0;
    }
    let latent = (image / VAE_SCALE).max(1);
    let channels = number_array(config, "block_out_channels");
    let mut peak = 0u64;
    for (level, channel) in channels.iter().enumerate() {
        let side = (latent >> level.min(7)).max(1);
        let elements = channel.saturating_mul(side).saturating_mul(side);
        peak = peak.max(elements);
    }
    // Resblocks, skip features and attention workspaces are not all live at once;
    // 16 is a conservative multiplier for the highest-resolution block.
    batch
        .saturating_mul(peak)
        .saturating_mul(bytes)
        .saturating_mul(16)
}

fn transformer_peak(config: &Value, image: u64, batch: u64, bytes: u64) -> u64 {
    if config.is_null() {
        return 0;
    }
    let heads = number(config, "num_attention_heads").unwrap_or(24).max(1);
    let head_dim = config["attention_head_dim"]
        .as_u64()
        .or_else(|| {
            config["attention_head_dim"]
                .as_array()
                .and_then(|items| items.first())
                .and_then(Value::as_u64)
        })
        .unwrap_or(128)
        .max(1);
    let hidden = number(config, "hidden_size").unwrap_or(heads * head_dim);
    let patch = number(config, "patch_size").unwrap_or(2).max(1);
    let scale = VAE_SCALE.saturating_mul(patch).max(1);
    let tokens = (image / scale).max(1);
    let tokens = tokens.saturating_mul(tokens);
    batch
        .saturating_mul(tokens)
        .saturating_mul(hidden)
        .saturating_mul(bytes)
        .saturating_mul(8)
}

fn vae_peak(config: &Value, image: u64, batch: u64, bytes: u64) -> u64 {
    if config.is_null() {
        return 0;
    }
    let channels = number_array(config, "block_out_channels");
    if channels.is_empty() {
        return 0;
    }
    let latent = (image / VAE_SCALE).max(1);
    let count = channels.len();
    let mut peak = 0u64;
    for level in 0..count {
        let side = latent.saturating_mul(1u64 << level.min(7));
        let channel = channels[count - 1 - level];
        let elements = channel.saturating_mul(side).saturating_mul(side);
        peak = peak.max(elements);
    }
    // Decoder input, skip connection and output are live together at the peak level.
    batch
        .saturating_mul(peak)
        .saturating_mul(bytes)
        .saturating_mul(3)
}

fn default_image(class: &str) -> u64 {
    let compact: String = class
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase();
    if compact.contains("stablediffusionxl")
        || compact.contains("stablediffusion3")
        || compact.contains("flux")
        || compact.contains("pixart")
        || compact.contains("kolors")
    {
        1024
    } else {
        512
    }
}

pub async fn estimate(ctx: &Ctx, files: &[(String, u64)]) -> Result<Value, String> {
    let index = fetch_json(
        &ctx.source,
        &ctx.repository,
        &ctx.revision,
        "model_index.json",
    )
    .await?;
    let pipeline = index["_class_name"].as_str().unwrap_or("DiffusersPipeline");
    let mut warnings: Vec<String> = Vec::new();
    let mut assumptions: Vec<String> = Vec::new();
    let mut components: Vec<Component> = Vec::new();
    let mut configs: BTreeMap<String, Value> = BTreeMap::new();
    let mut weights = Weights::default();
    let mut tensors = 0usize;
    for (name, value) in index.as_object().into_iter().flatten() {
        if name.starts_with('_') {
            continue;
        }
        let Some(class) = class_of(value) else {
            continue;
        };
        let paths = component_files(files, name);
        if paths.is_empty() {
            continue;
        }
        let (part, count) = component_weights(ctx, &paths).await?;
        let bytes = part.bytes;
        weights.merge(&part);
        tensors += count;
        components.push(Component {
            name: name.clone(),
            class: class.clone(),
            bytes,
        });
        let config = fetch_json(
            &ctx.source,
            &ctx.repository,
            &ctx.revision,
            &format!("{name}/config.json"),
        )
        .await
        .unwrap_or(Value::Null);
        if (class.to_ascii_lowercase().contains("unet")
            || class.to_ascii_lowercase().contains("transformer")
            || class.to_ascii_lowercase().contains("vae")
            || class.to_ascii_lowercase().contains("autoencoder")
            || class.to_ascii_lowercase().contains("text")
            || class.to_ascii_lowercase().contains("clip")
            || class.to_ascii_lowercase().contains("t5"))
            && config.is_object()
        {
            configs.insert(name.clone(), config);
        }
        if components.len() > 64 {
            return Err("Diffusers 组件超过 64 个".into());
        }
    }
    if weights.bytes == 0 {
        return Err("Diffusers 仓库没有可读取的 Safetensors 组件权重".into());
    }
    let target = match ctx.weight_dtype.as_str() {
        "bf16" => Some("BF16"),
        "fp16" => Some("F16"),
        "fp32" => Some("F32"),
        _ => None,
    };
    let original = weights.bytes;
    let casted = weights.cast(target);
    let bytes = dtype_bytes(&casted);
    let image = ctx
        .image_size
        .filter(|value| (64..=4096).contains(value))
        .unwrap_or_else(|| default_image(pipeline));
    if !image.is_multiple_of(VAE_SCALE) {
        warnings.push(format!(
            "图像边长 {image} 不是 {VAE_SCALE} 的倍数，按最近倍数估算。"
        ));
    }
    let image = (image / VAE_SCALE).max(1) * VAE_SCALE;
    if ctx.image_size.is_none() {
        assumptions.push(format!(
            "未指定图像边长，按 {pipeline} 默认 {image} px 估算。"
        ));
    }
    if casted.bytes != original {
        assumptions.push("组件字节按仓库原精度显示；合计权重已按所选精度换算。".into());
    }

    let unet = configs.get("unet").cloned().unwrap_or(Value::Null);
    let transformer = configs.get("transformer").cloned().unwrap_or(Value::Null);
    let vae = configs.get("vae").cloned().unwrap_or(Value::Null);
    let text_configs: Vec<Value> = configs
        .iter()
        .filter(|(name, _)| name.contains("text_encoder"))
        .map(|(_, config)| config.clone())
        .collect();

    let denoise = unet_peak(&unet, image, ctx.batch, bytes).max(transformer_peak(
        &transformer,
        image,
        ctx.batch,
        bytes,
    ));
    let decode = vae_peak(&vae, image, ctx.batch, bytes);
    let text = text_peak(&text_configs, ctx.batch, bytes);
    let activations = denoise.max(decode).max(text);
    if activations == 0 {
        warnings.push("未能识别去噪或 VAE 结构，运行时激活开销按 0 计。".into());
    }
    let runtime = RUNTIME_RESERVE;
    let overhead = activations.saturating_add(runtime);
    let total = casted.bytes.saturating_add(overhead);
    let recommended = ((total as f64) / UTILIZATION).ceil() as u64;
    let gpu_bytes = ctx.gpu_gib.map(|value| (value * GIB) as u64);
    let usable = gpu_bytes.map(|value| (value as f64 * UTILIZATION) as u64);
    let fits = usable.map(|usable| total <= usable);
    if fits == Some(false) {
        warnings.push("估算总量超过所选显存的 90% 可用额度。".into());
    }
    components.sort_by(|left, right| right.bytes.cmp(&left.bytes));
    let component_json: Vec<Value> = components
        .iter()
        .map(|component| {
            json!({"name": component.name, "class": component.class, "bytes": component.bytes})
        })
        .collect();
    let dtypes: Vec<Value> = casted
        .dtypes
        .iter()
        .map(|(dtype, entry)| {
            json!({"dtype": dtype, "bytes": entry.bytes, "parameters": entry.params})
        })
        .collect();
    assumptions.push(format!(
        "峰值按 {image} px、批大小 {}、每元素 {bytes} 字节估算。",
        ctx.batch
    ));
    assumptions
        .push("去噪与 VAE 解码按内存高效注意力、无 VAE tiling、无 CPU/磁盘 offload 估算。".into());
    assumptions.push(format!(
        "运行时预留 {:.1} GiB，覆盖 CUDA 上下文、框架工作区与分配器碎片。",
        RUNTIME_RESERVE as f64 / GIB
    ));
    assumptions
        .push("Diffusers 峰值无法仅凭仓库元数据唯一确定；本结果是工程估算，不是实测。".into());

    Ok(json!({
        "source": ctx.source,
        "repository": ctx.repository,
        "revision": ctx.revision,
        "format": "diffusers",
        "quantization": Value::Null,
        "modelType": pipeline,
        "architecture": pipeline,
        "generative": false,
        "parameters": casted.params,
        "tensors": tensors,
        "contextLength": 0,
        "batchSize": ctx.batch,
        "imageSize": image,
        "weightDtype": ctx.weight_dtype,
        "weights": {"bytes": casted.bytes, "parameters": casted.params, "dtypes": dtypes},
        "components": component_json,
        "kvCache": {
            "bytes": 0,
            "dtype": "—",
            "tokens": 0,
            "batchSize": ctx.batch,
            "fullLayers": 0,
            "otherLayers": 0
        },
        "overhead": {
            "bytes": overhead,
            "activations": activations,
            "graphs": 0,
            "runtime": runtime,
            "encoder": 0
        },
        "total": total,
        "recommendedGpuMemory": recommended,
        "utilization": UTILIZATION,
        "gpuMemoryBytes": gpu_bytes,
        "usableGpuMemoryBytes": usable,
        "fits": fits,
        "warnings": warnings,
        "assumptions": assumptions,
        "notes": [
            "组件权重按各目录 Safetensors 头部精确统计。",
            "激活峰值取文本编码、去噪、VAE 解码三个阶段的最大值，不累加三个阶段。",
            "未计 ControlNet、LoRA、IP-Adapter 等可选组件。"
        ]
    }))
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn component_files_only_collects_component_safetensors() {
        let files = vec![
            ("unet/diffusion_pytorch_model.safetensors".to_string(), 100),
            (
                "unet/diffusion_pytorch_model.safetensors.index.json".to_string(),
                100,
            ),
            ("unet/config.json".to_string(), 100),
            ("vae/diffusion_pytorch_model.safetensors".to_string(), 100),
        ];
        let paths = component_files(&files, "unet");
        assert_eq!(paths.len(), 1);
        assert!(paths[0].0.ends_with(".safetensors"));
    }

    #[test]
    fn vae_peak_uses_highest_resolution_level() {
        let config = json!({"block_out_channels": [128, 256, 512, 512]});
        let peak = vae_peak(&config, 1024, 1, 2);
        assert_eq!(peak, 805_306_368);
        assert_eq!(vae_peak(&Value::Null, 1024, 1, 2), 0);
    }

    #[test]
    fn unet_and_transformer_peaks_are_bounded() {
        let unet = json!({"block_out_channels": [320, 640, 1280, 1280]});
        assert_eq!(unet_peak(&unet, 1024, 1, 2), 167_772_160);
        let transformer = json!({
            "num_attention_heads": 24,
            "attention_head_dim": 128,
            "patch_size": 2,
            "hidden_size": 3072
        });
        assert!(transformer_peak(&transformer, 1024, 1, 2) > 0);
        assert_eq!(transformer_peak(&Value::Null, 1024, 1, 2), 0);
    }

    #[test]
    fn text_peak_and_default_image_are_sane() {
        let config = json!({"hidden_size": 4096, "max_position_embeddings": 512});
        assert_eq!(text_peak(&[config], 1, 2), 4096 * 512 * 2 * 4);
        assert_eq!(default_image("StableDiffusionXLPipeline"), 1024);
        assert_eq!(default_image("StableDiffusionPipeline"), 512);
    }
}
