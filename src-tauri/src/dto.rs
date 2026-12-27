//! 前后端共用的配置与集成 DTO。

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct NavLinkDto {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct NavGroupDto {
    pub name: String,
    pub links: Vec<NavLinkDto>,
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct NetworkConfigDto {
    pub default_interface: String,
    pub profiles: Vec<NetworkProfileDto>,
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct NetworkProfileDto {
    pub profile_id: String,
    pub name: String,
    pub mode: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ip: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub mask: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub gateway: String,
    pub dns_display: String,
}

#[derive(Debug, Serialize)]
pub struct CliTenantSummary {
    pub tenant_id: String,
    pub alias: String,
    pub region: String,
    pub machine_count: usize,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct ConfigSampleDto {
    pub id: String,
    pub name: String,
    pub for_file: String,
    pub content: String,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct IntegrationTargetDto {
    pub id: String,
    pub name: String,
    pub config_path: String,
    pub integrated: bool,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct SkillIntegrationTargetDto {
    pub id: String,
    pub name: String,
    pub skill_path: String,
    pub integrated: bool,
}

pub use crate::mcp::catalog::{McpToolCategory, McpToolItem};
