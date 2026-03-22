//! 翻译工具独立配置（~/.lml-tool/translate.toml）

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::paths::translate_config_path;

const DEFAULT_SYSTEM_GENERAL: &str = "You are a professional translator.";
const DEFAULT_SYSTEM_TECH: &str = "You are a professional technical translator. Preserve terminology, units, and code identifiers accurately; prefer industry-standard equivalents.";
const DEFAULT_SYSTEM_BUSINESS: &str =
    "You are a professional business translator. Use formal, natural register appropriate for corporate communication.";

const DEFAULT_TRI_SYSTEM_GENERAL: &str = "You only output compact JSON objects. You maintain a tri-lingual pad (Chinese zh, Japanese ja, English en): follow user instructions exactly and return valid JSON with keys \"zh\", \"ja\", \"en\" only.";
const DEFAULT_TRI_SYSTEM_TECH: &str = "You only output compact JSON objects. You are a technical translator for a tri-lingual pad (zh, ja, en). Preserve terminology and identifiers; return valid JSON with keys \"zh\", \"ja\", \"en\" only.";
const DEFAULT_TRI_SYSTEM_BUSINESS: &str = "You only output compact JSON objects. You are a business translator for a tri-lingual pad (zh, ja, en). Use appropriate formal tone; return valid JSON with keys \"zh\", \"ja\", \"en\" only.";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranslateModeConfig {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub tri_system_prompt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranslateSettings {
    #[serde(default = "default_detect_method")]
    pub default_detect_method: String,
    #[serde(default = "default_tri_debounce_secs")]
    pub tri_debounce_secs: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_mode_id: Option<String>,
    #[serde(default)]
    pub modes: Vec<TranslateModeConfig>,
}

fn default_detect_method() -> String {
    "franc".to_string()
}

fn default_tri_debounce_secs() -> f64 {
    0.65
}

fn default_modes() -> Vec<TranslateModeConfig> {
    vec![
        TranslateModeConfig {
            id: "general".to_string(),
            label: "常规".to_string(),
            system_prompt: DEFAULT_SYSTEM_GENERAL.to_string(),
            tri_system_prompt: DEFAULT_TRI_SYSTEM_GENERAL.to_string(),
        },
        TranslateModeConfig {
            id: "tech".to_string(),
            label: "科技".to_string(),
            system_prompt: DEFAULT_SYSTEM_TECH.to_string(),
            tri_system_prompt: DEFAULT_TRI_SYSTEM_TECH.to_string(),
        },
        TranslateModeConfig {
            id: "business".to_string(),
            label: "商务".to_string(),
            system_prompt: DEFAULT_SYSTEM_BUSINESS.to_string(),
            tri_system_prompt: DEFAULT_TRI_SYSTEM_BUSINESS.to_string(),
        },
    ]
}

impl Default for TranslateSettings {
    fn default() -> Self {
        Self {
            default_detect_method: default_detect_method(),
            tri_debounce_secs: default_tri_debounce_secs(),
            default_mode_id: None,
            modes: default_modes(),
        }
    }
}

fn clamp_debounce(secs: f64) -> f64 {
    secs.clamp(0.2, 5.0)
}

fn normalize_detect_method(s: &str) -> String {
    if s == "franc" {
        "franc".to_string()
    } else {
        "llm".to_string()
    }
}

/// 补全空模式列表、修正防抖与识别方式、校验 default_mode_id
pub fn normalize_settings(mut cfg: TranslateSettings) -> TranslateSettings {
    if cfg.modes.is_empty() {
        cfg.modes = default_modes();
    }
    cfg.tri_debounce_secs = clamp_debounce(cfg.tri_debounce_secs);
    cfg.default_detect_method = normalize_detect_method(&cfg.default_detect_method);

    let ids: HashSet<&str> = cfg.modes.iter().map(|m| m.id.as_str()).collect();
    if let Some(ref mid) = cfg.default_mode_id {
        if !ids.contains(mid.as_str()) {
            cfg.default_mode_id = None;
        }
    }

    cfg
}

pub fn load_translate_settings() -> Result<TranslateSettings, String> {
    let path = translate_config_path();
    let cfg = match std::fs::read_to_string(&path) {
        Ok(s) => {
            toml::from_str::<TranslateSettings>(&s).map_err(|e| format!("解析 translate.toml 失败: {e}"))?
        }
        Err(_) => TranslateSettings::default(),
    };
    Ok(normalize_settings(cfg))
}

fn validate_for_persist(cfg: &TranslateSettings) -> Result<(), String> {
    if cfg.modes.is_empty() {
        return Err("至少保留一个翻译模式".to_string());
    }
    let mut seen = HashSet::new();
    for m in &cfg.modes {
        let id = m.id.trim();
        if id.is_empty() {
            return Err("模式 id 不能为空".to_string());
        }
        if !seen.insert(id.to_string()) {
            return Err(format!("重复的模式 id: {id}"));
        }
    }
    Ok(())
}

pub fn save_translate_settings(cfg: &TranslateSettings) -> Result<(), String> {
    let cfg = normalize_settings(cfg.clone());
    validate_for_persist(&cfg)?;
    let path = translate_config_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let s = toml::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    std::fs::write(&path, s).map_err(|e| e.to_string())
}
