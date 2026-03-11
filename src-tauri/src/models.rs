//! 模型下载配置；HF 由 hf_hub 纯 Rust 实现（断点续传），Ollama 见 ollama 模块

use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ModelDownloadConfig {
    /// 模型默认保存目录
    #[serde(default)]
    pub default_save_path: String,
    /// Hugging Face token（下载需认证的模型/数据集）
    #[serde(default)]
    pub huggingface_token: String,
    /// 是否使用 HF 镜像（hf-mirror.com）下载
    #[serde(default)]
    pub use_hf_mirror: bool,
}

pub fn load(path: &Path) -> Result<ModelDownloadConfig, String> {
    if !path.exists() {
        return Ok(ModelDownloadConfig::default());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    toml::from_str(&s).map_err(|e| e.to_string())
}

pub fn save(path: &Path, cfg: &ModelDownloadConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let s = toml::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    std::fs::write(path, s).map_err(|e| e.to_string())
}
