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

// One descriptor list drives hydration, persistence and transaction snapshots.
fn fields(root: &Value) -> Vec<(String, Vec<String>, &'static str)> {
    let mut out = Vec::new();
    if let Some(tenants) = root.get("tenants").and_then(Value::as_table) {
        for (id, tenant) in tenants {
            if tenant.get("aws").and_then(Value::as_table).is_some() {
                for field in ["secret_access_key", "session_token"] {
                    out.push((
                        format!("ec2/{id}/{field}"),
                        vec!["tenants".into(), id.clone(), "aws".into()],
                        field,
                    ));
                }
            }
        }
    }
    for (section, field) in [
        ("llm", "api_key"),
        ("general", "mcp_auth_token"),
        ("voice_service", "api_key"),
    ] {
        if root.get(section).and_then(Value::as_table).is_some() {
            out.push((format!("{section}/{field}"), vec![section.into()], field));
        }
    }
    if let Some(services) = root
        .get("llm")
        .and_then(|v| v.get("services"))
        .and_then(Value::as_table)
    {
        for (id, service) in services {
            if service.is_table() {
                out.push((
                    format!("llm/services/{id}/api_key"),
                    vec!["llm".into(), "services".into(), id.clone()],
                    "api_key",
                ));
            }
        }
    }
    if let Some(services) = root
        .get("image_gen")
        .and_then(|v| v.get("services"))
        .and_then(Value::as_table)
    {
        for (id, service) in services {
            if service.is_table() {
                out.push((
                    format!("image_gen/services/{id}/api_key"),
                    vec!["image_gen".into(), "services".into(), id.clone()],
                    "api_key",
                ));
            }
        }
    }
    out
}

fn field_table<'a>(root: &'a mut Value, path: &[String]) -> &'a mut toml::map::Map<String, Value> {
    let mut current = root;
    for part in path {
        current = current.get_mut(part).expect("validated credential path");
    }
    current.as_table_mut().expect("validated credential table")
}

pub(crate) fn credential_keys(root: &Value) -> std::collections::HashSet<String> {
    let mut keys = env_credential_keys(root, false);
    keys.extend(fields(root).into_iter().map(|(key, _, _)| key));
    keys
}

/// Diagnostic export must never write or delete credentials.
pub fn scrub_root(root: &mut Value) {
    for (_, path, field) in fields(root) {
        let table = field_table(root, &path);
        if table.contains_key(field) {
            table.insert(field.into(), Value::String(String::new()));
        }
    }
    if let Some(env) = root.get_mut("env").and_then(Value::as_table_mut) {
        for id in env_project_ids(env) {
            let vars = project_secret_vars(env, &id);
            if let Some(profiles) = env
                .get_mut(&id)
                .and_then(|v| v.get_mut("profiles"))
                .and_then(Value::as_table_mut)
            {
                for (_, profile) in profiles.iter_mut() {
                    if let Some(table) = profile.as_table_mut() {
                        for var in &vars {
                            if table.contains_key(var) {
                                table.insert(var.clone(), Value::String(String::new()));
                            }
                        }
                    }
                }
            }
        }
    }
}

pub fn hydrate_root(root: &mut Value) -> Result<(), String> {
    for (key, path, field) in fields(root) {
        let table = field_table(root, &path);
        // Legacy empty token fields represented a stored credential. New saves
        // record intent separately, so a missing credential cannot disable auth.
        // The auth requirement only protects a running MCP server. With MCP
        // disabled it must not block every other settings page from loading.
        let mcp_enabled = table
            .get("mcp_enabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let required = field == "mcp_auth_token"
            && mcp_enabled
            && table
                .get("mcp_auth_required")
                .and_then(Value::as_bool)
                .unwrap_or_else(|| table.contains_key(field));
        if field == "mcp_auth_token"
            && table.get("mcp_auth_required").and_then(Value::as_bool) == Some(false)
        {
            table.remove(field);
            continue;
        }
        let present = table
            .get(field)
            .and_then(Value::as_str)
            .is_some_and(|s| !s.trim().is_empty());
        if !present {
            if let Some(value) = store::get_checked(&key)? {
                table.insert(field.into(), Value::String(value));
            } else if required {
                return Err("MCP 要求鉴权，但凭据缺失；请恢复凭据或明确关闭鉴权".into());
            }
        }
    }
    if let Some(table) = root.as_table_mut() {
        hydrate_env(table)?;
    }
    Ok(())
}

pub fn redact_root(root: &mut Value) -> Result<(), String> {
    for (key, path, field) in fields(root) {
        let table = field_table(root, &path);
        // Save inputs are hydrated snapshots: empty/missing means explicit clear.
        let value = table
            .get(field)
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_owned();
        if field == "mcp_auth_token" {
            table.insert(
                "mcp_auth_required".into(),
                Value::Boolean(!value.is_empty()),
            );
        }
        if value.is_empty() {
            store::delete(&key)?;
        } else {
            store::set(&key, &value)?;
        }
        if table.contains_key(field) {
            table.insert(field.into(), Value::String(String::new()));
        }
    }
    if let Some(table) = root.as_table_mut() {
        redact_env(table)?;
    }
    Ok(())
}

fn hydrate_env(root: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    let legacy_keys = root
        .get("_env_credentials_version")
        .and_then(Value::as_integer)
        != Some(2);
    let Some(env) = root.get_mut("env").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    hydrate_env_projects(env, legacy_keys, false)
}

fn redact_env(root: &mut toml::map::Map<String, Value>) -> Result<(), String> {
    let legacy_keys = root
        .get("_env_credentials_version")
        .and_then(Value::as_integer)
        != Some(2);
    let Some(env) = root.get_mut("env").and_then(|v| v.as_table_mut()) else {
        return Ok(());
    };
    // Resolve omitted fields before any credential writes can overwrite a legacy key.
    hydrate_env_projects(env, legacy_keys, true)?;
    redact_env_projects(env)?;
    root.insert("_env_credentials_version".into(), Value::Integer(2));
    Ok(())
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
        return explicit;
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

fn hydrate_env_projects(
    env: &mut toml::map::Map<String, Value>,
    legacy_keys: bool,
    only_missing: bool,
) -> Result<(), String> {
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
                let key = env_credential_key(&project_id, profile_id, var);
                let legacy = format!("env/{project_id}/{profile_id}/{var}");
                if only_missing && table.contains_key(var) {
                    continue;
                }
                if table
                    .get(var)
                    .and_then(Value::as_str)
                    .is_some_and(|v| !v.trim().is_empty())
                {
                    continue;
                }
                let stored = store::get_checked(if legacy_keys { &legacy } else { &key })?;
                if let Some(stored) = stored {
                    table.insert(var.clone(), Value::String(stored));
                }
            }
        }
    }
    Ok(())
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
                let key = env_credential_key(&project_id, profile_id, var);
                if let Some(value) = table.get(var).and_then(Value::as_str) {
                    if value.trim().is_empty() {
                        store::delete(&key)?;
                    } else {
                        store::set(&key, value)?;
                    }
                    table.insert(var.clone(), Value::String(String::new()));
                }
            }
        }
    }
    Ok(())
}

pub(crate) fn env_credential_key(project: &str, profile: &str, var: &str) -> String {
    fn encode(value: &str) -> String {
        value
            .replace('%', "%25")
            .replace('/', "%2F")
            .replace('\\', "%5C")
    }
    format!(
        "env/{}/{}/{}",
        encode(project),
        encode(profile),
        encode(var)
    )
}

pub(crate) fn env_credential_keys(root: &Value, legacy: bool) -> std::collections::HashSet<String> {
    let mut keys = std::collections::HashSet::new();
    if let Some(env) = root.get("env").and_then(Value::as_table) {
        for id in env_project_ids(env) {
            if let Some(profiles) = env[&id].get("profiles").and_then(Value::as_table) {
                for profile in profiles.keys() {
                    for var in project_secret_vars(env, &id) {
                        keys.insert(if legacy {
                            format!("env/{id}/{profile}/{var}")
                        } else {
                            env_credential_key(&id, profile, &var)
                        });
                    }
                }
            }
        }
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redact_then_hydrate_ec2_secret() {
        let _guard = store::TEST_SERIAL.lock().unwrap();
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

        hydrate_root(&mut root).unwrap();
        assert_eq!(
            root["tenants"]["t1"]["aws"]["secret_access_key"]
                .as_str()
                .unwrap(),
            "plain-secret"
        );
    }

    #[test]
    fn redact_llm_api_key_clears_toml() {
        let _guard = store::TEST_SERIAL.lock().unwrap();
        let mut root: Value = toml::from_str(
            r#"[llm]
api_key = "sk-test"
"#,
        )
        .unwrap();
        redact_root(&mut root).unwrap();
        assert_eq!(root["llm"]["api_key"].as_str().unwrap(), "");
        hydrate_root(&mut root).unwrap();
        assert_eq!(root["llm"]["api_key"].as_str().unwrap(), "sk-test");
    }

    #[test]
    fn redact_image_gen_service_api_key() {
        let _guard = store::TEST_SERIAL.lock().unwrap();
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
        hydrate_root(&mut root).unwrap();
        assert_eq!(
            root["image_gen"]["services"]["openai"]["api_key"]
                .as_str()
                .unwrap(),
            "sk-image-test"
        );
    }

    #[test]
    fn diagnostic_scrub_never_changes_store() {
        let _guard = store::TEST_SERIAL.lock().unwrap();
        store::set("llm/api_key", "current-value").unwrap();
        let mut root: Value = toml::from_str("[llm]\napi_key = 'stale-value'\n[env.diag]\nvars = ['API_KEY']\n[env.diag.profiles.one]\nAPI_KEY = 'env-secret'").unwrap();
        scrub_root(&mut root);
        assert_eq!(root["llm"]["api_key"].as_str(), Some(""));
        assert_eq!(
            root["env"]["diag"]["profiles"]["one"]["API_KEY"].as_str(),
            Some("")
        );
        assert_eq!(
            store::get_checked("llm/api_key").unwrap().as_deref(),
            Some("current-value")
        );
    }
}
