//! 用户级环境变量 profile DTO（保持与前端字段兼容）。

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct EnvVarDto {
    pub name: String,
    pub value: String,
    pub persisted: bool,
    pub persisted_value: Option<String>,
    pub process_value: Option<String>,
    pub source: String,
    pub process_differs: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ManagerEnvStateDto {
    pub manager: String,
    pub env_vars: Vec<EnvVarDto>,
    pub effective_value: String,
    pub effective_source: String,
    pub active_profile_id: String,
    pub matched_profile_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct EnvProfileSummaryDto {
    pub profile_id: String,
    pub name: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ManagerEnvConfigDto {
    pub manager: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub vars: Vec<String>,
    pub active: String,
    pub profiles: Vec<EnvProfileSummaryDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct EnvConfigDto {
    pub managers: Vec<ManagerEnvConfigDto>,
}
