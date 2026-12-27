//! 备份/恢复的配置段定义。

pub const FORMAT: &str = "lml-tool-backup";
/// 导出写入的格式版本；解密兼容 v1 与 v2，v1 没有 extra_files 与 frontend_prefs 字段。
pub const FORMAT_VERSION: u32 = 2;

/// 前端 localStorage 偏好段的 section id。
pub const UI_PREFERENCES_SECTION: &str = "ui_preferences";

pub struct BackupSectionDef {
    pub id: &'static str,
    pub label: &'static str,
    pub root_keys: &'static [&'static str],
}

pub const SECTIONS: &[BackupSectionDef] = &[
    BackupSectionDef {
        id: "general",
        label: "通用 / MCP",
        root_keys: &["general"],
    },
    BackupSectionDef {
        id: "llm",
        label: "页面自动化 LLM",
        root_keys: &["llm"],
    },
    BackupSectionDef {
        id: "ec2",
        label: "EC2",
        root_keys: &["tenants"],
    },
    BackupSectionDef {
        id: "nav",
        label: "网页导航",
        root_keys: &["nav"],
    },
    BackupSectionDef {
        id: "network",
        label: "网络",
        root_keys: &["network"],
    },
    BackupSectionDef {
        id: "proxy",
        label: "本地代理",
        root_keys: &["proxy"],
    },
    BackupSectionDef {
        id: "env",
        label: "环境变量",
        root_keys: &["env", "_env_credentials_version"],
    },
    BackupSectionDef {
        id: "image_gen",
        label: "图片生成",
        root_keys: &["image_gen"],
    },
    BackupSectionDef {
        id: "toolchain",
        label: "工具链",
        root_keys: &["toolchain"],
    },
    BackupSectionDef {
        id: "development_sources",
        label: "自定义软件源",
        root_keys: &["development_sources"],
    },
    BackupSectionDef {
        id: "network_proxy",
        label: "应用下载代理",
        root_keys: &["network_proxy"],
    },
    BackupSectionDef {
        id: "nlp_cache",
        label: "NLP 缓存目录",
        root_keys: &["nlp_cache"],
    },
    BackupSectionDef {
        id: "environment_scenes",
        label: "环境场景与工作模式",
        root_keys: &["environment_scenes"],
    },
    BackupSectionDef {
        id: "voice_input",
        label: "智能输入",
        root_keys: &["voice_input", "voice_service"],
    },
    BackupSectionDef {
        id: "port_forward",
        label: "SSH 端口转发",
        root_keys: &[],
    },
    BackupSectionDef {
        id: "ec2_ssh",
        label: "EC2 SSH 绑定",
        root_keys: &[],
    },
    BackupSectionDef {
        id: "dsh_plugins",
        label: "DSH 插件设置",
        root_keys: &[],
    },
    BackupSectionDef {
        id: "store_favorites",
        label: "获取与加速收藏",
        root_keys: &[],
    },
    BackupSectionDef {
        id: "desktop_destinations",
        label: "桌面跳转目的",
        root_keys: &[],
    },
    BackupSectionDef {
        id: "ui_preferences",
        label: "界面与工具偏好",
        root_keys: &[],
    },
    BackupSectionDef {
        id: "other",
        label: "其他扩展配置",
        root_keys: &[],
    },
];

/// section id → 配置目录下的固定文件名。备份内容只能通过本表解析目标文件，禁止任意路径。
const EXTRA_FILE_SECTIONS: &[(&str, &str)] = &[
    ("port_forward", "port-forward.json"),
    ("ec2_ssh", "ec2-ssh.json"),
    ("dsh_plugins", "dsh-plugins.toml"),
    ("store_favorites", "store-favorites.json"),
    ("desktop_destinations", "desktop-destinations.json"),
];

/// 段对应的独立配置文件名；非独立配置文件段返回 None。
pub fn extra_file_for_section(id: &str) -> Option<&'static str> {
    EXTRA_FILE_SECTIONS
        .iter()
        .find(|(section, _)| *section == id)
        .map(|(_, file)| *file)
}

/// 独立配置文件段对应的 section id；未知文件名返回 None。
pub fn section_for_extra_file(name: &str) -> Option<&'static str> {
    EXTRA_FILE_SECTIONS
        .iter()
        .find(|(_, file)| *file == name)
        .map(|(section, _)| *section)
}

pub fn all_section_ids() -> Vec<String> {
    SECTIONS.iter().map(|s| s.id.to_string()).collect()
}

pub fn normalize_section_ids(ids: &[String]) -> Result<Vec<String>, String> {
    if ids.is_empty() {
        return Ok(all_section_ids());
    }
    let mut out = Vec::new();
    for id in ids {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            continue;
        }
        if SECTIONS.iter().any(|s| s.id == trimmed) {
            if !out.iter().any(|x| x == trimmed) {
                out.push(trimmed.to_string());
            }
        } else {
            return Err(format!("未知配置段: {trimmed}"));
        }
    }
    if out.is_empty() {
        return Ok(all_section_ids());
    }
    Ok(out)
}

pub fn root_keys_for_sections(section_ids: &[String]) -> Vec<String> {
    let mut keys = Vec::new();
    for id in section_ids {
        if let Some(def) = SECTIONS.iter().find(|s| s.id == id.as_str()) {
            for key in def.root_keys {
                if !keys.iter().any(|k| k == key) {
                    keys.push((*key).to_string());
                }
            }
        }
    }
    keys
}

pub fn section_label(id: &str) -> &str {
    SECTIONS
        .iter()
        .find(|s| s.id == id)
        .map(|s| s.label)
        .unwrap_or(id)
}
