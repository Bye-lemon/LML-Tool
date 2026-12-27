use super::catalog::RiskLevel;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct PortListenerDto {
    pub protocol: String,
    pub local_address: String,
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk_level: Option<RiskLevel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct PortLookupDto {
    pub port: u16,
    pub in_use: bool,
    pub listeners: Vec<PortListenerDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct KillProcessResultDto {
    pub success: bool,
    pub pid: u32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct KillProcessPreviewDto {
    pub confirm_token: String,
    pub pid: u32,
    pub executable_path: String,
    pub started_at: String,
    pub listeners: Vec<PortListenerDto>,
}
