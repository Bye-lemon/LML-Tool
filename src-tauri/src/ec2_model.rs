//! EC2 配置中的租户 / 凭证结构（供 `config` 解析与 `ec2` 业务共用，避免 ec2↔config 模块循环依赖）

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct AwsCredsDto {
    pub alias: String,
    pub region: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub session_token: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct MachineDto {
    pub key: String,
    pub id: String,
    pub alias: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TenantDto {
    pub tenant_id: String,
    pub aws: AwsCredsDto,
    pub machines: Vec<MachineDto>,
}
