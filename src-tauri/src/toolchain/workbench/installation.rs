use super::dto::WorkbenchInstallationCheck;
use super::inventory::{base_dir, resolve, spec};
use super::{now_ms, redact};
use std::path::Path;
use std::process::Command;
use std::time::Duration;

// Microsoft AppInstallerErrors.h: no applications match the supplied criteria.
const NO_APPLICATIONS_FOUND: u32 = 0x8A150014;

fn parse_versions(output: &str, package_id: &str) -> Vec<String> {
    let mut table_started = false;
    let mut versions = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        if line.len() >= 3 && line.chars().all(|c| c == '-' || c.is_whitespace()) {
            table_started = true;
            continue;
        }
        if !table_started {
            continue;
        }
        let fields: Vec<_> = line.split_whitespace().collect();
        let Some(index) = fields.iter().position(|field| *field == package_id) else {
            continue;
        };
        // The field immediately after the exact package ID is the installed
        // version; the later Available column must never authorize uninstall.
        let Some(version) = fields.get(index + 1) else {
            continue;
        };
        if index == 0
            || version.len() > 64
            || !version.as_bytes().first().is_some_and(u8::is_ascii_digit)
            || !version
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-+".contains(c))
        {
            continue;
        }
        if !versions.iter().any(|existing| existing == version) {
            versions.push((*version).to_string());
        }
    }
    versions
}

fn interpret(
    package_id: &str,
    scope: &str,
    code: Option<i32>,
    stdout: &str,
    stderr: &str,
) -> Result<WorkbenchInstallationCheck, String> {
    let evidence = redact(&format!("{stdout}\n{stderr}"));
    if code != Some(0) && code.map(|value| value as u32) != Some(NO_APPLICATIONS_FOUND) {
        return Err(format!(
            "WinGet 安装记录核验失败（退出码 {code:?}）。{}",
            evidence.chars().take(4000).collect::<String>()
        ));
    }
    let versions = if code == Some(0) {
        parse_versions(stdout, package_id)
    } else {
        Vec::new()
    };
    let status = if code.map(|value| value as u32) == Some(NO_APPLICATIONS_FOUND) {
        "not_found"
    } else if versions.is_empty() {
        "unparsed"
    } else {
        "verified"
    };
    Ok(WorkbenchInstallationCheck {
        package_id: package_id.into(),
        scope: scope.into(),
        status: status.into(),
        versions,
        evidence: evidence.chars().take(32000).collect(),
        checked_at_ms: now_ms(),
    })
}

pub fn check_with_program(
    tool: &str,
    scope: &str,
    program: &Path,
) -> Result<WorkbenchInstallationCheck, String> {
    if !["user", "machine"].contains(&scope) {
        return Err("请选择用户或计算机作用域".into());
    }
    let package_id = spec(tool)?.winget.ok_or("该工具不通过 WinGet 独立管理")?;
    let result = crate::process::run(
        Command::new(program)
            .args([
                "list",
                "--id",
                package_id,
                "--exact",
                "--source",
                "winget",
                "--scope",
                scope,
                "--disable-interactivity",
                "--accept-source-agreements",
            ])
            .current_dir(base_dir()),
        Duration::from_secs(45),
    )?;
    interpret(
        package_id,
        scope,
        result.status.code(),
        &String::from_utf8_lossy(&result.stdout),
        &String::from_utf8_lossy(&result.stderr),
    )
}

pub fn check(tool: &str, scope: &str) -> Result<WorkbenchInstallationCheck, String> {
    check_with_program(tool, scope, &resolve("winget")?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_id_and_installed_column_only() {
        let output = "Name ID Version Available Source\n---------------------------------\nGo GoLang.Go 1.24.1 1.25.0 winget\nOther GoLang.Go.Other 9.0.0 winget\n";
        let result = interpret("GoLang.Go", "user", Some(0), output, "").unwrap();
        assert_eq!(result.status, "verified");
        assert_eq!(result.versions, ["1.24.1"]);
        assert_eq!(result.scope, "user");
    }
    #[test]
    fn localized_header_and_unknown_version_do_not_use_available_column() {
        assert_eq!(
            parse_versions(
                "名称 ID 版本 可用 源\n----------------\nGo GoLang.Go Unknown 1.25.0 winget",
                "GoLang.Go"
            ),
            Vec::<String>::new()
        );
        assert_eq!(
            parse_versions(
                "名称 ID 版本 源\n----------------\nGo GoLang.Go 1.24.1 winget",
                "GoLang.Go"
            ),
            ["1.24.1"]
        );
    }
    #[test]
    fn distinguishes_absence_failure_and_unrecognized_output() {
        assert_eq!(
            interpret(
                "GoLang.Go",
                "machine",
                Some(NO_APPLICATIONS_FOUND as i32),
                "no match",
                ""
            )
            .unwrap()
            .status,
            "not_found"
        );
        assert!(interpret("GoLang.Go", "user", Some(1), "", "source failed").is_err());
        assert_eq!(
            interpret("GoLang.Go", "user", Some(0), "Warning GoLang.Go 1.24.1", "")
                .unwrap()
                .status,
            "unparsed"
        );
    }
}
