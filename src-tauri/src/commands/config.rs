use std::path::PathBuf;

use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok, audit_log};
use crate::dto::ConfigSampleDto;
use crate::paths::config_dir;
use crate::unified_config::{self, CONFIG_FILE_NAME};

fn allowed_config_name(name: &str) -> Result<(), String> {
    if unified_config::is_allowed_config_file(name) {
        Ok(())
    } else {
        Err(format!("不允许的配置文件: {}", name))
    }
}

#[tauri::command]
pub fn get_config_dir() -> String {
    config_dir().to_string_lossy().to_string()
}

#[tauri::command]
pub fn init_config_dir() -> Result<String, String> {
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = unified_config::config_path();
    let mut created = Vec::new();
    if !path.exists() {
        let content = unified_config::default_config_content();
        unified_config::write_full(&content)?;
        created.push(CONFIG_FILE_NAME.to_string());
    }
    let msg = if created.is_empty() {
        "配置目录已存在，未创建新文件".to_string()
    } else {
        format!("已创建: {}", created.join(", "))
    };
    audit_log(
        "init_config_dir",
        json!({
            "dir": dir,
            "created": created,
            "message": msg,
        }),
    );
    Ok(msg)
}

#[tauri::command]
pub fn list_config_files() -> Result<Vec<String>, String> {
    Ok(unified_config::SECTION_VIRTUAL_FILES
        .iter()
        .map(|s| s.to_string())
        .collect())
}

#[tauri::command]
pub fn read_config_file(name: String) -> Result<String, String> {
    allowed_config_name(&name)?;
    let content = unified_config::read_section(&name)?;
    // Keep the Raw editor available to repair malformed TOML. Valid whole-file
    // views include the settings that previously lived in standalone JSON files.
    if name == CONFIG_FILE_NAME && content.parse::<toml::Value>().is_ok() {
        unified_config::migrate_application_settings()?;
        return unified_config::read_section(&name);
    }
    Ok(content)
}

#[tauri::command]
pub fn write_config_file(name: String, content: String) -> Result<(), String> {
    allowed_config_name(&name)?;
    let path = unified_config::config_path();
    let parent = path
        .parent()
        .ok_or_else(|| "配置文件路径缺少父目录".to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let res = unified_config::write_section(&name, &content);
    match &res {
        Ok(()) => audit_command_ok(
            "write_config_file",
            json!({
                "name": name,
                "path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "write_config_file",
            json!({
                "name": name,
                "path": path,
            }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn list_config_samples() -> Result<Vec<ConfigSampleDto>, String> {
    Ok(vec![
        ConfigSampleDto {
            id: "network-full".to_string(),
            name: "网络 - 完整示例（多 profile）".to_string(),
            for_file: "network.toml".to_string(),
            content: include_str!("../samples/network_full.toml").to_string(),
        },
        ConfigSampleDto {
            id: "ec2-minimal".to_string(),
            name: "EC2 - 最小示例".to_string(),
            for_file: "ec2.toml".to_string(),
            content: include_str!("../samples/ec2_minimal.toml").to_string(),
        },
        ConfigSampleDto {
            id: "nav-links".to_string(),
            name: "网页导航 - 常用链接".to_string(),
            for_file: "nav.toml".to_string(),
            content: include_str!("../samples/nav_links.toml").to_string(),
        },
        ConfigSampleDto {
            id: "proxy-full".to_string(),
            name: "本地代理 - 示例（多 profile）".to_string(),
            for_file: "proxy.toml".to_string(),
            content: include_str!("../samples/proxy_full.toml").to_string(),
        },
        ConfigSampleDto {
            id: "env-full".to_string(),
            name: "环境变量 - 示例（NPM/PIP/UV/Rustup/OpenAI）".to_string(),
            for_file: "env.toml".to_string(),
            content: include_str!("../samples/env_full.toml").to_string(),
        },
        ConfigSampleDto {
            id: "env-projects-sample".to_string(),
            name: "环境变量项目 - 自定义示例".to_string(),
            for_file: "env-projects.toml".to_string(),
            content: include_str!("../samples/env_projects.toml").to_string(),
        },
        ConfigSampleDto {
            id: "mirrors-full".to_string(),
            name: "镜像 - preset 与文件开关".to_string(),
            for_file: "mirrors.toml".to_string(),
            content: include_str!("../samples/mirrors.toml").to_string(),
        },
        ConfigSampleDto {
            id: "image-gen-minimal".to_string(),
            name: "GPT-Image - 最小示例".to_string(),
            for_file: "image-gen.toml".to_string(),
            content: include_str!("../samples/image_gen.toml").to_string(),
        },
        ConfigSampleDto {
            id: "config-full".to_string(),
            name: "完整配置 - 默认模板".to_string(),
            for_file: CONFIG_FILE_NAME.to_string(),
            content: unified_config::default_config_content(),
        },
    ])
}

pub fn cli_config_dir() -> PathBuf {
    config_dir()
}

pub fn cli_init_config_dir() -> Result<String, String> {
    init_config_dir()
}
