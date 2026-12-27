use std::path::PathBuf;

use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::dto::SkillIntegrationTargetDto;
use crate::error::AppError;

const LML_SKILL_SENTINEL: &str = "# lml-cli Skill";
const LML_SKILL_COMMANDS_PLACEHOLDER: &str = "{{LML_TOOL_COMMANDS}}";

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

fn render_lml_cli_skill() -> String {
    lml_cli_skill_template().replace(
        LML_SKILL_COMMANDS_PLACEHOLDER,
        &crate::cli::render_skill_commands_markdown(),
    )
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
    std::fs::write(path, render_lml_cli_skill()).map_err(|e| e.to_string())?;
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
pub fn get_skill_integration_targets() -> Result<Vec<SkillIntegrationTargetDto>, AppError> {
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
pub fn skill_integration_apply(agent_id: String) -> Result<(), AppError> {
    let targets = skill_integration_targets();
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| AppError::NotFound("未知智能体".to_string()))?;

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
    res.map_err(AppError::Io)
}

#[tauri::command]
pub fn skill_integration_remove(agent_id: String) -> Result<(), AppError> {
    let targets = skill_integration_targets();
    let path = targets
        .into_iter()
        .find(|(id, _, _)| *id == agent_id)
        .map(|(_, _, p)| p)
        .ok_or_else(|| AppError::NotFound("未知智能体".to_string()))?;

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
    res.map_err(AppError::Io)
}

#[cfg(test)]
mod cli_skill_acceptance_tests {
    use std::path::PathBuf;

    use super::*;

    const COMMAND_PLACEHOLDER: &str = "{{LML_TOOL_COMMANDS}}";

    const EXPECTED_COMMAND_LIST: &str = "\
- `lml-tool ec2 list-tenants [--json]`
- `lml-tool ec2 list-instances --tenant <value> [--json]`
- `lml-tool ec2 start --tenant <value> --instance <value> [--json]`
- `lml-tool ec2 stop --tenant <value> --instance <value> [--force] [--json]`
- `lml-tool ec2 reboot --tenant <value> --instance <value> [--json]`
- `lml-tool network interfaces [--json]`
- `lml-tool network profiles [--json]`
- `lml-tool network apply --profile <value> [--interface <value>] [--json]`
- `lml-tool proxy profiles [--json]`
- `lml-tool proxy apply --server-profile <value> [--bypass-profiles <value>]... [--bypass-local] [--json]`
- `lml-tool proxy disable [--json]`
- `lml-tool proxy state [--json]`
- `lml-tool env profiles [--json]`
- `lml-tool env state [--manager <value>] [--json]`
- `lml-tool env apply --manager <value> --profile <value> [--json]`
- `lml-tool config path [--json]`
- `lml-tool config init [--json]`
- `lml-tool config export --path <value> [--sections <value>]... [--json]`
- `lml-tool config preview --path <value> [--json]`
- `lml-tool config import --path <value> [--mode <value>] [--sections <value>]... [--json]`
- `lml-tool toolchain node detect [--project-dir <value>] [--json]`
- `lml-tool toolchain node install --tool <value> [--yes] [--json]`
- `lml-tool toolchain node nvm list [--json]`
- `lml-tool toolchain node nvm use --version <value> [--yes] [--json]`
- `lml-tool toolchain python detect [--project-dir <value>] [--json]`
- `lml-tool toolchain python install --tool <value> [--yes] [--json]`
- `lml-tool toolchain python use --path <value> [--yes] [--json]`
- `lml-tool toolchain bun detect [--project-dir <value>] [--json]`
- `lml-tool toolchain git detect [--json]`
- `lml-tool sources scan [--project-dir <value>] [--json]`
- `lml-tool sources preview --source <value> [--layers <value>]... --value <value> [--json]`
- `lml-tool sources apply --token <value> [--json]`
- `lml-tool sources backups [--json]`
- `lml-tool sources restore --id <value> [--json]`";

    const BASELINE_PREFIX: &str = r##"---
name: lml-cli
description: 通过 lml-tool CLI 操作本机 EC2、网络、代理、镜像源与配置。在用户需要管理 EC2 实例、切换网络/代理 profile、或查询 lml-tool 配置时使用。
---

# lml-cli Skill

你可以通过 `lml-tool` CLI 操作本机工具能力（EC2/网络/代理/镜像源/配置），优先使用命令行而不是 MCP / GUI。

## 可用命令
"##;

    const BASELINE_SUFFIX: &str = r##"## 使用规则

1. 先用 `--help` 或只读命令确认参数，再执行有副作用命令（start/stop/reboot/apply/disable）。
2. 对任何危险操作（如开关机、重启、网络切换、代理切换）在执行前必须 `Ask Human` 获取明确授权。
3. 自动化流程中默认追加 `--json`，并解析 JSON 结果。
4. 任何失败都应保留原始错误输出，不要吞掉错误。
5. 如需批量操作 EC2，先 `list-tenants` 再 `list-instances`，最后逐个实例执行动作。

## 常见流程

### 查看并启动一台 EC2

1. `lml-tool ec2 list-tenants --json`
2. `lml-tool ec2 list-instances --tenant <tenant_id> --json`
3. `lml-tool ec2 start --tenant <tenant_id> --instance <instance_id> --json`

### 切换网络 profile

1. `lml-tool network interfaces --json`
2. `lml-tool network profiles --json`
3. `lml-tool network apply --profile <profile_id> --interface "<interface_name>" --json`

### 应用代理 profile

1. `lml-tool proxy profiles --json`
2. `lml-tool proxy apply --profile <profile_id> --json`
3. `lml-tool proxy state --json`

### 切换包管理器镜像

1. `lml-tool env profiles --json`
2. `lml-tool env state --json`
3. `lml-tool env apply --manager npm --profile npmmirror --json`

### 修改软件源

1. `lml-tool sources scan --json`
2. `lml-tool sources preview --source npm --layers file,env --value https://registry.npmmirror.com --json`
3. `lml-tool sources apply --token <token> --json`
4. `lml-tool sources backups --json`
5. `lml-tool sources restore --id <backup_id> --json`

### 检测 Node / Python / Bun / Git 工具链

1. `lml-tool toolchain node detect --json`
2. `lml-tool toolchain node detect --project-dir . --json`（含项目 `.npmrc` 层）
3. `lml-tool toolchain python detect --json`
4. `lml-tool toolchain python detect --project-dir . --json`（含项目 uv.toml / poetry pyproject 层）
5. `lml-tool toolchain bun detect --json`
6. `lml-tool toolchain bun detect --project-dir . --json`（含项目 `bunfig.toml` 层）
7. `lml-tool toolchain git detect --json`
8. `lml-tool toolchain node install --tool pnpm --yes --json`（需 `--yes` 或 GUI 确认 token）

### nvm-windows 版本切换

1. `lml-tool toolchain node nvm list --json`
2. `lml-tool toolchain node nvm use --version 22.11.0 --yes --json`（需 `--yes` 或 GUI 确认 token）
3. 新开终端运行 `node -v` 验证；应用内检测可能滞后
"##;

    fn split_available_commands_section(template: &str) -> (String, String, String) {
        const HEADING: &str = "## 可用命令\n";
        const NEXT_HEADING: &str = "## 使用规则\n";
        let start = template.find(HEADING).expect("模板缺少「## 可用命令」标题");
        let body_start = start + HEADING.len();
        let next = template[body_start..]
            .find(NEXT_HEADING)
            .map(|offset| body_start + offset)
            .expect("模板缺少「## 使用规则」标题");
        (
            template[..body_start].to_string(),
            template[body_start..next].to_string(),
            template[next..].to_string(),
        )
    }

    fn fresh_temp_dir(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时钟")
            .as_nanos();
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("tmp")
            .join(format!(
                "lml-tool-skill-acceptance-{}-{}-{}",
                std::process::id(),
                label,
                nanos
            ));
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        dir
    }

    fn assert_template_has_unique_placeholder(template: &str) {
        assert_eq!(
            template.matches(COMMAND_PLACEHOLDER).count(),
            1,
            "AC-1: 模板必须恰好包含一次占位标记 {COMMAND_PLACEHOLDER}"
        );
    }

    #[test]
    fn ac1_template_available_commands_contains_only_placeholder() {
        let template = lml_cli_skill_template();
        assert_template_has_unique_placeholder(template);
        let (_, body, _) = split_available_commands_section(template);
        let lines: Vec<&str> = body
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        assert_eq!(
            lines,
            vec![COMMAND_PLACEHOLDER],
            "AC-1: 「可用命令」区块必须只有唯一占位标记，不能保留手写命令清单"
        );
        assert!(
            !body.contains("lml-tool"),
            "AC-1: 「可用命令」区块不得出现手写 lml-tool 命令行"
        );
    }

    #[test]
    fn ac1_template_preserves_all_text_outside_available_commands() {
        let template = lml_cli_skill_template();
        let (prefix, _, suffix) = split_available_commands_section(template);
        assert_eq!(
            prefix, BASELINE_PREFIX,
            "AC-1: 「## 可用命令」之前的文字必须逐字保留"
        );
        assert_eq!(
            suffix, BASELINE_SUFFIX,
            "AC-1: 「## 使用规则」及其后的文字必须逐字保留"
        );
    }

    #[test]
    fn ac4_skill_targets_keep_four_installation_paths() {
        let targets = skill_integration_targets();
        let ids: Vec<&str> = targets.iter().map(|(id, _, _)| id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "cursor_skill",
                "codex_skill",
                "hermes_skill",
                "claude_code_skill"
            ],
            "AC-4/AC-6: 四个安装目标标识与顺序不得改变"
        );
        let expected_suffixes = [
            PathBuf::from(".cursor")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
            PathBuf::from(".codex")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
            PathBuf::from(".hermes")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
            PathBuf::from(".claude")
                .join("skills")
                .join("lml-cli")
                .join("SKILL.md"),
        ];
        for ((_, _, path), expected_suffix) in targets.iter().zip(expected_suffixes.iter()) {
            assert!(
                path.ends_with(expected_suffix),
                "AC-4/AC-6: 目标路径 {} 应以 {} 结尾",
                path.display(),
                expected_suffix.display()
            );
        }
    }

    #[test]
    fn ac4_skill_check_keeps_sentinel_behavior() {
        let dir = fresh_temp_dir("check");
        let path = dir.join("SKILL.md");
        assert!(!skill_integration_check(&path), "不存在的文件应返回 false");
        std::fs::write(&path, "普通内容").expect("写入测试文件");
        assert!(!skill_integration_check(&path), "无哨兵文件应返回 false");
        std::fs::write(&path, "lml-cli Skill").expect("写入测试文件");
        assert!(!skill_integration_check(&path), "缺少 # 前缀不应命中哨兵");
        std::fs::write(&path, format!("前置内容\n{LML_SKILL_SENTINEL}\n后置内容"))
            .expect("写入测试文件");
        assert!(skill_integration_check(&path), "含哨兵文件应返回 true");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ac4_apply_writes_full_template_without_placeholder() {
        let template = lml_cli_skill_template();
        let dir = fresh_temp_dir("apply");
        let path = dir
            .join(".cursor")
            .join("skills")
            .join("lml-cli")
            .join("SKILL.md");
        skill_integration_apply_to_path(&path).expect("AC-4: 写出 SKILL.md 应成功");
        let written = std::fs::read_to_string(&path).expect("读取写出文本");
        assert!(
            !written.contains(COMMAND_PLACEHOLDER),
            "AC-4: 写出文本不得残留占位标记"
        );
        assert!(
            skill_integration_check(&path),
            "AC-4: 写出后哨兵检查必须为 true"
        );
        assert!(
            written.starts_with(BASELINE_PREFIX),
            "AC-4: 写出文本应保留模板「可用命令」之前的文字"
        );
        assert!(
            written.ends_with(BASELINE_SUFFIX),
            "AC-4: 写出文本应保留模板「使用规则」及其后的文字"
        );
        assert_ne!(written, template, "AC-4: 写出文本应是组装后的完整文本");
        let (_, body, _) = split_available_commands_section(&written);
        let lines: Vec<&str> = body
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        assert!(!lines.is_empty(), "AC-4: 生成的命令清单不得为空");
        assert!(
            lines
                .iter()
                .all(|line| line.starts_with("- `lml-tool ") && line.ends_with('`')),
            "AC-4: 命令清单每行应为 - `lml-tool ...` 形式: {lines:?}"
        );
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("- `lml-tool proxy apply --server-profile ")),
            "AC-3/AC-4: 写出文本的 proxy apply 必须使用 --server-profile"
        );
        assert!(
            !lines
                .iter()
                .any(|line| line.starts_with("- `lml-tool proxy apply --profile ")),
            "AC-3/AC-4: 旧的 proxy apply --profile 不得出现"
        );
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("- `lml-tool config export ")),
            "AC-3/AC-4: 必须出现 config export"
        );
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("- `lml-tool config preview ")),
            "AC-3/AC-4: 必须出现 config preview"
        );
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("- `lml-tool config import ")),
            "AC-3/AC-4: 必须出现 config import"
        );
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("- `lml-tool toolchain python use ")),
            "AC-3/AC-4: 必须出现 toolchain python use"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ac4_apply_writes_template_with_independent_expected_command_list() {
        let template = lml_cli_skill_template();
        assert_template_has_unique_placeholder(template);
        let expected = template.replace(COMMAND_PLACEHOLDER, EXPECTED_COMMAND_LIST);
        let dir = fresh_temp_dir("strict");
        let path = dir.join("SKILL.md");
        skill_integration_apply_to_path(&path).expect("AC-4: 写出 SKILL.md 应成功");
        let written = std::fs::read_to_string(&path).expect("读取写出文本");
        assert_eq!(
            written, expected,
            "AC-4: 写出文本必须是模板替换独立期望命令清单后的完整文本"
        );
        assert!(!written.contains(COMMAND_PLACEHOLDER));
        assert!(skill_integration_check(&path));
        std::fs::remove_dir_all(&dir).ok();
    }
}
