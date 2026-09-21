use super::empty_table;
use crate::env::{normalize_env_project, parse_env_projects};
use toml::{value::Table, Value};

pub(super) fn env_projects_fragment(root_table: &Table) -> Table {
    let mut projects = empty_table();
    let Some(env) = root_table.get("env").and_then(|v| v.as_table()) else {
        let mut fragment = empty_table();
        fragment.insert("projects".to_string(), Value::Table(projects));
        return fragment;
    };
    for (id, section_val) in parse_env_projects(env) {
        let mut project = empty_table();
        if let Some(label) = section_val.label {
            project.insert("label".to_string(), Value::String(label));
        }
        if let Some(vars) = section_val.vars {
            project.insert(
                "vars".to_string(),
                Value::Array(vars.into_iter().map(Value::String).collect()),
            );
        }
        if let Some(secret_vars) = section_val.secret_vars {
            project.insert(
                "secret_vars".to_string(),
                Value::Array(secret_vars.into_iter().map(Value::String).collect()),
            );
        }
        projects.insert(id, Value::Table(project));
    }
    let mut fragment = empty_table();
    fragment.insert("projects".to_string(), Value::Table(projects));
    fragment
}

fn sync_custom_profile_keys(section: &mut Table, vars: &[String]) {
    let profiles = section.entry("profiles".to_string()).or_insert_with(|| {
        let mut default_profile = empty_table();
        for var in vars {
            default_profile.insert(var.clone(), Value::String(String::new()));
        }
        let mut profiles = empty_table();
        profiles.insert("default".to_string(), Value::Table(default_profile));
        Value::Table(profiles)
    });
    let Some(profiles_table) = profiles.as_table_mut() else {
        return;
    };
    for (_, profile) in profiles_table.iter_mut() {
        let Some(table) = profile.as_table_mut() else {
            continue;
        };
        table.retain(|k, _| k == "name" || vars.iter().any(|v| v == k));
        for var in vars {
            table
                .entry(var.clone())
                .or_insert_with(|| Value::String(String::new()));
        }
    }
}

pub(super) fn merge_env_projects(root_table: &mut Table, projects: &Table) -> Result<(), String> {
    let previous = root_table
        .get("env")
        .and_then(Value::as_table)
        .cloned()
        .unwrap_or_default();
    let mut next = previous.clone();
    next.retain(|id, value| normalize_env_project(id, value).is_none());
    let mut sources = std::collections::HashSet::new();
    for (id, value) in projects {
        if id.trim().is_empty() {
            return Err("项目 ID 不能为空".into());
        }
        let project = value.as_table().ok_or("项目定义须为表")?;
        let vars: Vec<String> = project
            .get("vars")
            .and_then(Value::as_array)
            .ok_or("项目必须定义变量")?
            .iter()
            .map(|v| v.as_str().map(str::to_string).ok_or("变量名须为字符串"))
            .collect::<Result<_, _>>()?;
        let mut unique = std::collections::HashSet::new();
        for var in &vars {
            let valid = !var.is_empty()
                && var.bytes().enumerate().all(|(i, c)| {
                    c == b'_' || c.is_ascii_alphabetic() || (i > 0 && c.is_ascii_digit())
                });
            if !valid || !unique.insert(var.to_ascii_uppercase()) {
                return Err("变量名不能为空、重复或包含非法字符".into());
            }
        }
        if vars.is_empty() {
            return Err("至少定义一个环境变量".into());
        }
        let source = project
            .get("__source_id")
            .and_then(Value::as_str)
            .unwrap_or(id);
        let is_new = source.is_empty();
        if !is_new && !sources.insert(source.to_string()) {
            return Err("同一项目不能迁移到多个目标".into());
        }
        if !is_new && source != id && !previous.contains_key(source) {
            return Err(format!("待迁移项目 {source} 不存在，请重新加载配置"));
        }
        if source != id
            && previous.contains_key(id)
            && !projects
                .values()
                .any(|p| p.get("__source_id").and_then(Value::as_str) == Some(id))
        {
            return Err(format!("目标项目 {id} 已存在"));
        }
        let mut section = previous
            .get(if is_new { "" } else { source })
            .and_then(Value::as_table)
            .cloned()
            .unwrap_or_default();
        let renames = project.get("__var_renames").and_then(Value::as_table);
        if let Some(renames) = renames {
            let old_vars = section
                .get("vars")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut used = std::collections::HashSet::new();
            for (new, old) in renames {
                let old = old.as_str().ok_or("变量迁移来源须为字符串")?;
                if !vars.contains(new)
                    || !old_vars.iter().any(|v| v.as_str() == Some(old))
                    || !used.insert(old.to_ascii_uppercase())
                {
                    return Err("变量迁移来源无效或重复，请重新加载配置".into());
                }
            }
        }
        if let Some(profiles) = section.get_mut("profiles").and_then(Value::as_table_mut) {
            for (_, profile) in profiles.iter_mut() {
                let table = profile.as_table_mut().ok_or("Profile 须为表")?;
                let old = table.clone();
                let mut consumed = std::collections::HashSet::new();
                table.retain(|k, _| k == "name");
                for var in &vars {
                    let source_var = renames
                        .and_then(|r| r.get(var))
                        .and_then(Value::as_str)
                        .unwrap_or(var);
                    let matches: Vec<_> = old
                        .iter()
                        .filter(|(k, _)| *k != "name" && k.eq_ignore_ascii_case(source_var))
                        .collect();
                    if matches.len() > 1
                        || (!matches.is_empty()
                            && !consumed.insert(source_var.to_ascii_uppercase()))
                    {
                        return Err(format!("变量 {source_var} 存在大小写或迁移冲突"));
                    }
                    table.insert(
                        var.clone(),
                        matches
                            .first()
                            .map(|(_, v)| (*v).clone())
                            .unwrap_or(Value::String(String::new())),
                    );
                }
            }
        }
        section.insert(
            "label".into(),
            project
                .get("label")
                .cloned()
                .unwrap_or(Value::String(id.clone())),
        );
        section.insert(
            "vars".into(),
            Value::Array(vars.iter().cloned().map(Value::String).collect()),
        );
        if let Some(secrets) = project.get("secret_vars") {
            let entries = secrets.as_array().ok_or("secret_vars 须为数组")?;
            if entries
                .iter()
                .any(|v| v.as_str().is_none_or(|s| !vars.iter().any(|var| var == s)))
            {
                return Err("凭据变量必须包含在 vars 中".into());
            }
            section.insert("secret_vars".into(), secrets.clone());
        } else {
            section.remove("secret_vars");
        }
        sync_custom_profile_keys(&mut section, &vars);
        next.insert(id.clone(), Value::Table(section));
    }
    root_table.insert("env".into(), Value::Table(next));
    Ok(())
}
