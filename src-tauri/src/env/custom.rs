//! 统一 env 项目的 apply / query / summaries。

use super::dto::{EnvProfileSummaryDto, ManagerEnvStateDto};
use super::parse::{var_is_secret, RawEnvProject};
use super::platform::{
    collect_env_var, collect_env_var_secret, mask_secret, read_effective_env, state_shell,
};

pub(crate) fn project_profile_summary(profile: &toml::Value, section: &RawEnvProject) -> String {
    let vars = section.vars.clone().unwrap_or_default();
    let Some(table) = profile.as_table() else {
        return "—".into();
    };
    for var in &vars {
        let Some(raw) = table.get(var).and_then(|v| v.as_str()) else {
            continue;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if var_is_secret(var, section) {
            return mask_secret(trimmed);
        }
        return crate::text::truncate(trimmed, 45);
    }
    "—".into()
}

pub(crate) fn project_profile_name(profile: &toml::Value, profile_id: &str) -> String {
    profile
        .as_table()
        .and_then(|t| t.get("name"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| profile_id.to_string())
}

pub(crate) fn project_profile_summaries(section: &RawEnvProject) -> Vec<EnvProfileSummaryDto> {
    let profiles = section.profiles.clone().unwrap_or_default();
    let mut out: Vec<_> = profiles
        .iter()
        .map(|(id, profile)| EnvProfileSummaryDto {
            profile_id: id.clone(),
            name: project_profile_name(profile, id),
            summary: project_profile_summary(profile, section),
        })
        .collect();
    out.sort_by(|a, b| a.profile_id.cmp(&b.profile_id));
    out
}

fn profile_value(value: Option<&str>) -> &str {
    value.filter(|v| !v.trim().is_empty()).unwrap_or("")
}

fn profile_matches(profile: &toml::Value, vars: &[String]) -> bool {
    let Some(table) = profile.as_table() else {
        return false;
    };
    for var in vars {
        let expected = profile_value(table.get(var).and_then(|v| v.as_str()));
        let actual = read_effective_env(var).unwrap_or_default();
        if expected != actual {
            return false;
        }
    }
    true
}

pub(crate) fn project_changes(
    section: &RawEnvProject,
    profile_id: &str,
) -> Result<Vec<(String, Option<String>)>, String> {
    let vars = section
        .vars
        .as_ref()
        .filter(|v| !v.is_empty())
        .ok_or("env 项目 vars 为空")?;
    let profiles = section.profiles.as_ref().ok_or("env 项目无 profiles")?;
    let profile = profiles
        .get(profile_id)
        .ok_or_else(|| format!("未找到 profile: {profile_id}"))?;
    let table = profile.as_table().ok_or("profile 须为 TOML 表")?;
    let mut changes = Vec::new();
    for var in vars {
        let raw = table.get(var);
        if raw.is_some_and(|v| !v.is_str()) {
            return Err(format!("环境变量 {var} 的值必须是字符串"));
        }
        let val = profile_value(raw.and_then(|v| v.as_str()));
        let value = if val.is_empty() {
            None
        } else {
            Some(val.to_string())
        };
        super::platform::validate_env_input(var, value.as_deref())?;
        changes.push((var.clone(), value));
    }
    Ok(changes)
}

pub(crate) fn query_project(project_id: &str, section: &RawEnvProject) -> ManagerEnvStateDto {
    let vars = section.vars.clone().unwrap_or_default();
    let active = section.active.clone().unwrap_or_default();
    let profiles = section.profiles.clone().unwrap_or_default();
    let env_vars: Vec<_> = vars
        .iter()
        .map(|name| {
            if var_is_secret(name, section) {
                collect_env_var_secret(name)
            } else {
                collect_env_var(name)
            }
        })
        .collect();
    let effective = env_vars
        .iter()
        .find(|e| !e.value.is_empty())
        .map(|e| e.value.clone())
        .unwrap_or_else(|| "未设置".into());
    let matched = profiles.iter().find_map(|(id, profile)| {
        if profile_matches(profile, &vars) {
            Some(id.clone())
        } else {
            None
        }
    });
    state_shell(project_id, &active, env_vars, effective, matched)
}

#[cfg(test)]
mod value_tests {
    use super::*;

    #[test]
    fn summary_truncation_handles_mixed_unicode_without_panicking() {
        let raw = format!("{}中文😀{}", "a".repeat(44), "尾".repeat(20));
        let profile: toml::Value = toml::Value::Table(
            [("DISPLAY".into(), toml::Value::String(raw))]
                .into_iter()
                .collect(),
        );
        let section = RawEnvProject {
            vars: Some(vec!["DISPLAY".into()]),
            ..Default::default()
        };
        assert_eq!(
            project_profile_summary(&profile, &section),
            format!("{}中…", "a".repeat(44))
        );
    }

    #[test]
    fn malformed_profile_value_is_rejected_instead_of_deleting_variable() {
        let section: RawEnvProject =
            toml::from_str("vars = ['A']\n[profiles.bad]\nA = 123").unwrap();
        assert!(project_changes(&section, "bad")
            .unwrap_err()
            .contains("必须是字符串"));
    }

    #[test]
    fn preserve_nonblank_environment_values_exactly() {
        assert_eq!(profile_value(Some(" password ")), " password ");
        assert_eq!(profile_value(Some(" ")), "");
        assert_eq!(profile_value(None), "");
    }
}
