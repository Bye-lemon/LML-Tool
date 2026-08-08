// 解析 ~/.lml-tool/config.toml 中的 [tenants.*] 段，与 docs/配置/ec2.md 一致
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

use crate::ec2_model::{AwsCredsDto, MachineDto, TenantDto};

#[derive(Debug, Deserialize)]
struct RawToml {
    tenants: Option<HashMap<String, RawTenant>>,
}

#[derive(Debug, Deserialize)]
struct RawTenant {
    aws: Option<RawAws>,
    machines: Option<HashMap<String, RawMachine>>,
}

#[derive(Debug, Deserialize)]
struct RawAws {
    alias: Option<String>,
    region: Option<String>,
    access_key_id: String,
    secret_access_key: String,
    session_token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawMachine {
    id: String,
    alias: String,
}

pub fn load_ec2_config(
    path: &Path,
) -> Result<Vec<TenantDto>, Box<dyn std::error::Error + Send + Sync>> {
    if !path.exists() {
        return Ok(vec![]);
    }
    let s = fs::read_to_string(path)?;
    let mut val: toml::Value = toml::from_str(&s)?;
    crate::secrets::hydrate_root(&mut val);
    let raw: RawToml = val
        .try_into()
        .map_err(|e: toml::de::Error| -> Box<dyn std::error::Error + Send + Sync> { e.into() })?;
    let tenants = raw.tenants.unwrap_or_default();
    let mut result = Vec::new();
    for (tid, t) in tenants {
        let aws = match &t.aws {
            Some(a) => a,
            None => continue,
        };
        let aws_dto = AwsCredsDto {
            alias: aws.alias.clone().unwrap_or(tid.clone()),
            region: aws
                .region
                .clone()
                .unwrap_or_else(|| "us-east-1".to_string()),
            access_key_id: aws.access_key_id.clone(),
            secret_access_key: aws.secret_access_key.clone(),
            session_token: aws.session_token.clone(),
        };
        // HashMap 迭代顺序不稳定；按配置键排序，避免刷新后机器/IP 看起来“错位”
        let mut machines: Vec<MachineDto> = t
            .machines
            .unwrap_or_default()
            .into_iter()
            .filter_map(|(k, v)| {
                if v.id.is_empty() || v.alias.is_empty() {
                    None
                } else {
                    Some(MachineDto {
                        key: k,
                        id: v.id,
                        alias: v.alias,
                    })
                }
            })
            .collect();
        machines.sort_by(|a, b| a.key.cmp(&b.key));
        result.push(TenantDto {
            tenant_id: tid,
            aws: aws_dto,
            machines,
        });
    }
    result.sort_by(|a, b| a.tenant_id.cmp(&b.tenant_id));
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::load_ec2_config;
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn machines_and_tenants_are_sorted_by_key() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("lml-ec2-sort-{stamp}.toml"));
        let mut f = std::fs::File::create(&path).expect("create");
        write!(
            f,
            r#"
[tenants.zeta.aws]
alias = "Z"
region = "us-east-1"
access_key_id = "AKIA"
secret_access_key = "SECRET"

[tenants.zeta.machines.m2]
id = "i-bbbbbbbbbbbbbbbbb"
alias = "Second"

[tenants.zeta.machines.m1]
id = "i-aaaaaaaaaaaaaaaaa"
alias = "First"

[tenants.alpha.aws]
alias = "A"
region = "us-east-1"
access_key_id = "AKIA"
secret_access_key = "SECRET"

[tenants.alpha.machines.web]
id = "i-ccccccccccccccccc"
alias = "Web"
"#
        )
        .expect("write");

        let tenants = load_ec2_config(&path).expect("load");
        let _ = std::fs::remove_file(&path);
        assert_eq!(
            tenants
                .iter()
                .map(|t| t.tenant_id.as_str())
                .collect::<Vec<_>>(),
            vec!["alpha", "zeta"]
        );
        let zeta = &tenants[1];
        assert_eq!(
            zeta.machines
                .iter()
                .map(|m| m.key.as_str())
                .collect::<Vec<_>>(),
            vec!["m1", "m2"]
        );
    }
}
