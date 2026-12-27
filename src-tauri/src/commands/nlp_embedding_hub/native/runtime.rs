use super::*;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

/// 首次本机推理要现场装 Python 依赖：uv 的进度不是机器可读的，所以这里不造百分比，
/// 只把这一段登记成可取消的活动，让面板至少能显示它跑了多久。
pub(crate) fn prepare_requested(message: &Value) -> bool {
    message["prepareRuntime"].as_bool().unwrap_or(false)
}

pub(crate) async fn infer(
    cache: crate::commands::nlp_embedding_cache::EmbeddingVerifiedCache,
    job: u64,
    model: String,
    message: Value,
    channel: Option<crate::progress_channel::HostChannel<Value>>,
) -> Result<Value, String> {
    let activity = prepare_requested(&message).then(|| {
        let cancel_job = job;
        std::sync::Arc::new(crate::activity::begin_activity(
            "准备本机推理环境",
            crate::activity::ActivitySource::Environment,
            Some(std::sync::Arc::new(move || {
                crate::commands::nlp_embedding_cancel(cancel_job);
            })),
        ))
    });
    if let Some(activity) = &activity {
        activity.detail(format!("{} · 第一次会慢，因为没有缓存", model));
    }
    let result = infer_inner(cache, job, model, message, channel).await;
    if let Some(activity) = activity {
        let cancelled = active(job).is_err();
        if let Ok(handle) = std::sync::Arc::try_unwrap(activity) {
            match (&result, cancelled) {
                (Ok(_), _) => handle.finish(Ok(())),
                (Err(_), true) => handle.finish(Err(crate::task_manager::TaskError::cancelled())),
                (Err(error), false) => {
                    handle.finish(Err(crate::task_manager::TaskError::failed(error)))
                }
            }
        }
    }
    result
}

async fn infer_inner(
    cache: crate::commands::nlp_embedding_cache::EmbeddingVerifiedCache,
    job: u64,
    model: String,
    message: Value,
    channel: Option<crate::progress_channel::HostChannel<Value>>,
) -> Result<Value, String> {
    active(job)?;
    let lock = crate::commands::nlp::DOWNLOAD.lock();
    tokio::pin!(lock);
    let _guard = loop {
        active(job)?;
        tokio::select! { guard = &mut lock => break guard, _ = tokio::time::sleep(Duration::from_millis(100)) => {} }
    };
    let spec = registry::model_spec(&model)?;
    validate_protocol(&spec)?;
    let cancelled = Arc::new(AtomicBool::new(false));
    let signal = cancelled.clone();
    let mut task =
        tauri::async_runtime::spawn_blocking(move || run(&cache, spec, message, &signal, channel));

    loop {
        tokio::select! {
            result = &mut task => {
                let result = result.map_err(|e| e.to_string())?;
                if let Err(error) = active(job) {
                    if let Ok(ref value) = result {
                        if let Some(session) = value["runtimeSession"].as_str() { super::resident::release(session)?; }
                    }
                    return Err(error);
                }
                return result;
            },
            _ = tokio::time::sleep(Duration::from_millis(100)) => {
                if active(job).is_err() { cancelled.store(true, Ordering::Release); }
            }
        }
    }
}

fn run(
    cache: &crate::commands::nlp_embedding_cache::EmbeddingVerifiedCache,
    spec: ModelSpec,
    message: Value,
    cancelled: &AtomicBool,
    channel: Option<crate::progress_channel::HostChannel<Value>>,
) -> Result<Value, String> {
    let model_dir = crate::commands::nlp_embedding_cache::directory_for(&spec)?;
    let cache = crate::commands::nlp_embedding_cache::inspect(cache, &spec.id, false)?;
    if !cache.files_verified {
        return Err(format!(
            "模型文件不完整或校验失败，请重新添加模型：{}",
            cache.error
        ));
    }
    // Requests contain user text. A private per-call temporary directory is deleted on drop.
    let root = crate::commands::nlp_cache::cache_root()?.join("embedding-runtime");
    regular(&root)?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let temp = root.join(format!("{}-{stamp}", std::process::id()));
    fs::create_dir(&temp).map_err(|e| e.to_string())?;
    struct Cleanup(std::path::PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(temp.clone());
    let script = temp.join("embedding.py");
    let input = temp.join("input.json");
    let output_path = temp.join("output.json");
    fs::write(&script, include_str!("runtime.py")).map_err(|e| e.to_string())?;
    let prepare = message["prepareRuntime"].as_bool().unwrap_or(false);
    let input_bytes = serde_json::to_vec(
        &serde_json::json!({"spec":spec,"directory":model_dir,"message":message}),
    )
    .map_err(|e| e.to_string())?;
    if input_bytes.len() > 16 * 1024 * 1024 {
        return Err("本机推理请求超过 16 MiB".into());
    }
    fs::write(&input, input_bytes).map_err(|e| e.to_string())?;
    let local_uv = dirs::home_dir()
        .unwrap_or_default()
        .join(".local/bin/uv.exe");
    let mut command = crate::process::hidden_command(if local_uv.is_file() {
        local_uv
    } else {
        "uv".into()
    });
    command.args(["run", "--no-project", "--isolated", "--python", "3.12"]);
    if !prepare {
        command.arg("--offline");
    }
    let kind = spec.protocol["backend"].as_str().ok_or("未登记运行时")?;
    let device = message["config"]["executionDevice"]
        .as_str()
        .unwrap_or("CPU");
    if !matches!(device, "CPU" | "GPU" | "NPU") {
        return Err("无效的推理设备".into());
    }
    match kind {
        "gguf" => {
            if device == "GPU" {
                command.args([
                    "--extra-index-url",
                    "https://abetlen.github.io/llama-cpp-python/whl/vulkan",
                ]);
            } else if device == "NPU" {
                return Err("GGUF 本机推理目前支持 CPU 或 Vulkan GPU；请选择其中一种设备".into());
            }
            command.args(["--with", "llama-cpp-python==0.3.35"]);
        }
        "onnx" => {
            if device != "CPU" {
                command.args(["--with", "openvino==2025.4.1"]);
            }
            command.args([
                "--with",
                "transformers==4.57.6",
                "--with",
                if device == "CPU" {
                    "onnxruntime==1.22.1"
                } else {
                    "onnxruntime-openvino==1.24.1"
                },
                "--with",
                "onnx==1.19.1",
                "--with",
                "sentencepiece==0.2.1",
                "--with",
                "protobuf==6.33.5",
            ]);
        }
        _ => {
            command.args([
                "--with",
                "transformers==4.57.6",
                "--with",
                "torch==2.8.0",
                "--with",
                "sentencepiece==0.2.1",
                "--with",
                "protobuf==6.33.5",
            ]);
        }
    }
    command
        .arg("python")
        .arg(&script)
        .arg("--serve")
        .env("HF_HUB_OFFLINE", "1")
        .env("TRANSFORMERS_OFFLINE", "1")
        .env("PYTHONUTF8", "1")
        .env("PYTHONUNBUFFERED", "1");
    crate::commands::network_proxy::configure_command(
        &crate::commands::network_proxy::get_network_proxy()?,
        &mut command,
    )?;
    if let Some(ref channel) = channel {
        let _ = channel.send(serde_json::json!({"type":"progress","detail":if prepare {"准备本机推理环境并加载模型…"} else {"加载本机模型…"}}));
    }
    let request_id = format!("{stamp}");
    let key = serde_json::to_string(&serde_json::json!([spec, model_dir, device, prepare]))
        .map_err(|e| e.to_string())?;
    let result = super::resident::execute(
        &mut command,
        key,
        serde_json::json!({"id":request_id,"input":input,"output":output_path}),
        cancelled,
        channel,
    );
    if let Err(error) = result {
        let detail = fs::read(&output_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .and_then(|value| value["error"].as_str().map(str::to_owned));
        return Err(detail.unwrap_or(error));
    }
    let parsed = (|| {
        if fs::metadata(&output_path).map_err(|e| e.to_string())?.len() > 512 * 1024 * 1024 {
            return Err("推理结果超过 512 MiB，请减少样本数".into());
        }
        let result: Value =
            serde_json::from_slice(&fs::read(output_path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        if result["fingerprint"] != spec.fingerprint {
            return Err("本机推理结果模型身份不一致".into());
        }
        Ok::<_, String>(result)
    })();
    let mut result = match parsed {
        Ok(result) => result,
        Err(error) => {
            super::resident::release(&request_id)?;
            return Err(error);
        }
    };
    result["runtimeSession"] = Value::String(request_id);
    Ok(result)
}
