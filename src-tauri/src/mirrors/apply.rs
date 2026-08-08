//! 镜像 preset 应用（env + file）。

use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::env;
use crate::paths::env_config_path;

use super::config_files::{
    apply_bunfig, apply_cargo_mirror, apply_gradle_init, apply_maven_mirror, apply_npmrc_file,
    apply_pip_ini, apply_uv_toml, trusted_host_for_pip_preset,
};
use super::dto::{ApplyReportDto, ApplyScope, ApplyStepDto};
use super::presets::{env_profile_for_preset, load_mirrors_config, validate_preset_id};

pub fn apply_mirror_preset(
    ecosystem: &str,
    preset_id: &str,
    scope: ApplyScope,
) -> Result<ApplyReportDto, String> {
    let cfg = load_mirrors_config()?;
    let url = validate_preset_id(&cfg, preset_id)?;
    let with_backup = true;
    let mut steps = Vec::new();

    let apply_env = matches!(scope, ApplyScope::Env | ApplyScope::Both);
    let apply_file = matches!(scope, ApplyScope::File | ApplyScope::Both);

    if apply_env {
        if let Some((manager, profile_id)) = env_profile_for_preset(ecosystem, preset_id) {
            match env::apply_env_profile(&env_config_path(), manager, profile_id) {
                Ok(msg) => steps.push(ApplyStepDto {
                    layer: "env".into(),
                    action: format!("apply_env_profile {manager}/{profile_id}"),
                    detail: msg,
                    success: true,
                }),
                Err(e) => steps.push(ApplyStepDto {
                    layer: "env".into(),
                    action: format!("apply_env_profile {manager}/{profile_id}"),
                    detail: e.clone(),
                    success: false,
                }),
            }
        } else if ecosystem == "goproxy" || ecosystem == "rustup" {
            steps.push(ApplyStepDto {
                layer: "env".into(),
                action: "skip".into(),
                detail: format!("生态 {ecosystem} 无 env profile 映射，请先在 env.toml 配置"),
                success: false,
            });
        }
    }

    if apply_file {
        let file_step = match ecosystem {
            "npm" if cfg.files.npmrc => apply_npmrc_file(&url, with_backup),
            "bun" if cfg.files.bunfig => apply_bunfig(&url, with_backup),
            "pip" if cfg.files.pip_ini => {
                let host = trusted_host_for_pip_preset(preset_id, &url);
                apply_pip_ini(&url, host.as_deref(), with_backup)
            }
            "uv" if cfg.files.uv_toml => apply_uv_toml(&url, with_backup),
            "maven" if cfg.files.maven_settings => apply_maven_mirror(&url, with_backup),
            "gradle" if cfg.files.gradle_init => apply_gradle_init(&url, with_backup),
            "cargo" if cfg.files.cargo_config => apply_cargo_mirror(&url, with_backup),
            eco => Ok(ApplyStepDto {
                layer: "file".into(),
                action: "skip".into(),
                detail: format!("生态 {eco} 文件写入未启用或不支持"),
                success: false,
            }),
        };
        steps.push(file_step?);
    }

    let all_ok = steps.iter().all(|s| s.success);
    let message = if all_ok {
        format!("已应用 {ecosystem} preset {preset_id}")
    } else {
        format!("部分步骤失败: {ecosystem} preset {preset_id}")
    };

    let report = ApplyReportDto {
        ecosystem: ecosystem.to_string(),
        preset_id: preset_id.to_string(),
        scope,
        steps,
        message: message.clone(),
    };

    if all_ok {
        audit_command_ok(
            "mirrors_apply",
            json!({
                "ecosystem": ecosystem,
                "preset_id": preset_id,
                "scope": format!("{:?}", scope),
                "message": message,
            }),
        );
    } else {
        audit_command_err(
            "mirrors_apply",
            json!({
                "ecosystem": ecosystem,
                "preset_id": preset_id,
                "scope": format!("{:?}", scope),
            }),
            &message,
        );
    }

    if all_ok {
        Ok(report)
    } else {
        Err(message)
    }
}
