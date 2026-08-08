//! config.toml 敏感字段 hydrate / redact。

use toml::Value;

use super::store;

fn is_secret_env_var(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    upper.contains("SECRET")
        || upper.contains("PASSWORD")
        || upper.contains("TOKEN")
        || upper.ends_with("_KEY")
        || upper.contains("API_KEY")
}

pub fn hydrate_root(root: &mut Value) {
    let Some(root_table) = root.as_table_mut() else {
        return;
    };

    hydrate_tenants(root_table);
    hydrate_llm(root_table);
    hydrate_image_gen(root_table);
    hydrate_general(root_table);
    hydrate_env(root_table);
}

pub fn redact_root(root: &mut Value) -> Result<(), String> {
    let Some(root_table) = root.as_table_mut() else {
        return Ok(());
    };

    redact_tenants(root_table)?;
    redact_llm(root_table)?;
    redact_image_gen(root_table)?;
    redact_general(root_table)?;
    redact_env(root_table)?;
    Ok(())
}

fn hydrate_string_field(key: &str, table: &mut toml::map::Map<String, Value>, field: &str) {
    let current = table
        .get(field)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if !current.is_empty() {
        return;
    }
    if let Some(stored) = store::get(key) {
        table.insert(field.to_string(), Value::String(stored));
    }
}

fn redact_string_field(
    key: &str,
    table: &mut toml::map::Map<String, Value>,
    field: &str,
) -> Result<(), String> {
    let Some(value) = table
        .get(field)
        .and_then(|v| v.as_str())
        .map(str::to_string)
    else {
        return Ok(());
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        // 留空 TOML；若凭据库中已有值则保留（避免表单未回传密钥时误删）
        table.insert(field.to_string(), Value::String(String::new()));
        return Ok(());
    }
    store::set(key, trimmed)?;
    table.insert(field.to_string(), Value::String(String::new()));
    Ok(())
}

fn hydrate_tenants(root: &mut toml::map::Map<String, Value>) {
    let Some(tenants) = root.get_mut("tenants").and_then(|v| v.as_table_mut()) else {
        return;
    };
    for (tenant_id, tenant) in tenants.iter_mut() {
        let Some(aws) = tenant
            .as_table_mut()
            .and_then(|t| t.get_mut("aws"))
            .and_then(|v| v.as_table_mut())
        else {
            continue;
        };
        hydrate_string_field(
            &format!("ec2/{tenant_id}/secret_access_key"),
            aws,
            "secret_access_key",
        );
        hydrate_string_field(
            &format!("ec2/{tenant_id}/session_token"),
            aws,
            "session_token",
        );
    }
}

fn redact_tenants(root: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    let Some(tenants) = root.get_mut("tenants").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    for (tenant_id, tenant) in tenants.iter_mut() {
        let Some(aws) = tenant
            .as_table_mut()
            .and_then(|t| t.get_mut("aws"))
            .and_then(|v| v.as_table_mut())
        else {
            continue;
        };
        redact_string_field(
            &format!("ec2/{tenant_id}/secret_access_key"),
            aws,
            "secret_access_key",
        )?;
        redact_string_field(
            &format!("ec2/{tenant_id}/session_token"),
            aws,
            "session_token",
        )?;
    }
    Ok(())
}

fn hydrate_llm(root: &mut toml::map::Map<String, Value>) {
    let Some(llm) = root.get_mut("llm").and_then(|v| v.as_table_mut()) else {
        return;
    };
    hydrate_string_field("llm/api_key", llm, "api_key");
}

fn redact_llm(root: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    let Some(llm) = root.get_mut("llm").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    redact_string_field("llm/api_key", llm, "api_key")
}

fn hydrate_image_gen(root: &mut toml::map::Map<String, Value>) {
    let Some(image_gen) = root.get_mut("image_gen").and_then(|v| v.as_table_mut()) else {
        return;
    };
    let Some(services) = image_gen.get_mut("services").and_then(|v| v.as_table_mut()) else {
        return;
    };
    for (service_id, service) in services.iter_mut() {
        let Some(table) = service.as_table_mut() else {
            continue;
        };
        hydrate_string_field(
            &format!("image_gen/services/{service_id}/api_key"),
            table,
            "api_key",
        );
    }
}

fn redact_image_gen(root: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    let Some(image_gen) = root.get_mut("image_gen").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    let Some(services) = image_gen.get_mut("services").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    for (service_id, service) in services.iter_mut() {
        let Some(table) = service.as_table_mut() else {
            continue;
        };
        redact_string_field(
            &format!("image_gen/services/{service_id}/api_key"),
            table,
            "api_key",
        )?;
    }
    Ok(())
}

fn hydrate_general(root: &mut toml::map::Map<String, Value>) {
    let Some(general) = root.get_mut("general").and_then(|v| v.as_table_mut()) else {
        return;
    };
    hydrate_string_field("general/mcp_auth_token", general, "mcp_auth_token");
}

fn redact_general(root: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    let Some(general) = root.get_mut("general").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    redact_string_field("general/mcp_auth_token", general, "mcp_auth_token")
}

fn hydrate_env(root: &mut toml::map::Map<String, Value>) {
    let Some(env) = root.get_mut("env").and_then(|v| v.as_table_mut()) else {
        return;
    };
    hydrate_env_projects(env);
}

fn redact_env(root: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    let Some(env) = root.get_mut("env").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    redact_env_projects(env)
}

fn project_secret_vars(env: &toml::map::Map<String, Value>, project_id: &str) -> Vec<String> {
    let Some(section) = env.get(project_id).and_then(|v| v.as_table()) else {
        return Vec::new();
    };
    if let Some(arr) = section.get("secret_vars").and_then(|v| v.as_array()) {
        let explicit: Vec<String> = arr
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect();
        if !explicit.is_empty() {
            return explicit;
        }
    }
    project_vars(env, project_id)
        .into_iter()
        .filter(|v| is_secret_env_var(v))
        .collect()
}

fn project_vars(env: &toml::map::Map<String, Value>, project_id: &str) -> Vec<String> {
    env.get(project_id)
        .and_then(|v| v.as_table())
        .and_then(|t| t.get("vars"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn env_project_ids(env: &toml::map::Map<String, Value>) -> Vec<String> {
    env.iter()
        .filter_map(|(id, value)| {
            if crate::env::normalize_env_project(id, value).is_some() {
                Some(id.clone())
            } else {
                None
            }
        })
        .collect()
}

fn hydrate_env_projects(env: &mut toml::map::Map<String, Value>) {
    for project_id in env_project_ids(env) {
        let secret_vars = project_secret_vars(env, &project_id);
        if secret_vars.is_empty() {
            continue;
        }
        let Some(section) = env.get_mut(&project_id).and_then(|v| v.as_table_mut()) else {
            continue;
        };
        let Some(profiles) = section.get_mut("profiles").and_then(|v| v.as_table_mut()) else {
            continue;
        };
        for (profile_id, profile) in profiles.iter_mut() {
            let Some(table) = profile.as_table_mut() else {
                continue;
            };
            for var in &secret_vars {
                hydrate_string_field(&format!("env/{project_id}/{profile_id}/{var}"), table, var);
            }
        }
    }
}

fn redact_env_projects(env: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    for project_id in env_project_ids(env) {
        let secret_vars = project_secret_vars(env, &project_id);
        if secret_vars.is_empty() {
            continue;
        }
        let Some(section) = env.get_mut(&project_id).and_then(|v| v.as_table_mut()) else {
            continue;
        };
        let Some(profiles) = section.get_mut("profiles").and_then(|v| v.as_table_mut()) else {
            continue;
        };
        for (profile_id, profile) in profiles.iter_mut() {
            let Some(table) = profile.as_table_mut() else {
                continue;
            };
            for var in &secret_vars {
                redact_string_field(&format!("env/{project_id}/{profile_id}/{var}"), table, var)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redact_then_hydrate_ec2_secret() {
        let mut root: Value = toml::from_str(
            r#"[tenants.t1.aws]
access_key_id = "AKIA"
secret_access_key = "plain-secret"
"#,
        )
        .unwrap();

        redact_root(&mut root).unwrap();
        assert_eq!(
            root["tenants"]["t1"]["aws"]["secret_access_key"]
                .as_str()
                .unwrap(),
            ""
        );

        hydrate_root(&mut root);
        assert_eq!(
            root["tenants"]["t1"]["aws"]["secret_access_key"]
                .as_str()
                .unwrap(),
            "plain-secret"
        );
    }

    #[test]
    fn redact_llm_api_key_clears_toml() {
        let mut root: Value = toml::from_str(
            r#"[llm]
api_key = "sk-test"
"#,
        )
        .unwrap();
        redact_root(&mut root).unwrap();
        assert_eq!(root["llm"]["api_key"].as_str().unwrap(), "");
        hydrate_root(&mut root);
        assert_eq!(root["llm"]["api_key"].as_str().unwrap(), "sk-test");
    }

    #[test]
    fn redact_image_gen_service_api_key() {
        let mut root: Value = toml::from_str(
            r#"[image_gen.services.openai]
api_key = "sk-image-test"
"#,
        )
        .unwrap();
        redact_root(&mut root).unwrap();
        assert_eq!(
            root["image_gen"]["services"]["openai"]["api_key"]
                .as_str()
                .unwrap(),
            ""
        );
        hydrate_root(&mut root);
        assert_eq!(
            root["image_gen"]["services"]["openai"]["api_key"]
                .as_str()
                .unwrap(),
            "sk-image-test"
        );
    }
}
