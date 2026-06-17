use std::path::PathBuf;

use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::dto::SkillIntegrationTargetDto;

const LML_SKILL_SENTINEL: &str = "# lml-cli Skill";

pub(crate) fn skill_integration_targets() -> Vec<(String, String, PathBuf)> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        out.push((
            "cursor_skill".to_string(),
            "Cursor（Skill）".to_string(),
            home.join(".cursor")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
        out.push((
            "codex_skill".to_string(),
            "Codex（Skill）".to_string(),
            home.join(".codex")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
        out.push((
            "hermes_skill".to_string(),
            "Hermes（Skill）".to_string(),
            home.join(".hermes")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
        out.push((
            "claude_code_skill".to_string(),
            "Claude Code（Skill）".to_string(),
            home.join(".claude")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ));
    }
    out
}

fn lml_cli_skill_template() -> &'static str {
    include_str!("../../../samples/lml_cli_skill.md")
}

fn skill_integration_check(path: &std::path::Path) -> bool {
    if !path.exists() {
        return false;
    }
    let s = match std::fs::read_to_string(path) {
        Ok(s) => s,
        Err(_) => return false,
    };
    s.contains(LML_SKILL_SENTINEL)
}

fn skill_integration_apply_to_path(path: &std::path::Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, lml_cli_skill_template()).map_err(|e| e.to_string())?;
    Ok(())
}

fn skill_integration_remove_from_path(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    std::fs::remove_file(path).map_err(|e| e.to_string())?;
    Ok(())
}

fn legacy_cursor_rule_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".cursor").join("rules").join("lml-cli-skill.mdc"))
}

#[tauri::command]
pub fn get_skill_integration_targets() -> Result<Vec<SkillIntegrationTargetDto>, String> {
    let targets = skill_integration_targets();
    let mut out = Vec::new();
    for (id, name, path) in targets {
        let integrated = skill_integration_check(&path);
        out.push(SkillIntegrationTargetDto {
            skill_path: path.to_string_lossy().to_string(),
            id,
            name,
            integrated,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn skill_integration_apply(agent_id: String) -> Result<(), String> {
    let targets = skill_integration_targets();
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| "未知智能体".to_string())?;

    if agent_id == "cursor_skill" {
        if let Some(p) = legacy_cursor_rule_path() {
            let _ = std::fs::remove_file(p);
        }
    }
    let res = skill_integration_apply_to_path(&path);
    match &res {
        Ok(()) => audit_command_ok(
            "skill_integration_apply",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "skill_integration_apply",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn skill_integration_remove(agent_id: String) -> Result<(), String> {
    let targets = skill_integration_targets();
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| "未知智能体".to_string())?;

    if agent_id == "cursor_skill" {
        if let Some(p) = legacy_cursor_rule_path() {
            let _ = std::fs::remove_file(p);
        }
    }
    let res = skill_integration_remove_from_path(&path);
    match &res {
        Ok(()) => audit_command_ok(
            "skill_integration_remove",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "skill_integration_remove",
            json!({
                "agent_id": agent_id,
                "skill_path": path,
            }),
            err,
        ),
    }
    res
}
