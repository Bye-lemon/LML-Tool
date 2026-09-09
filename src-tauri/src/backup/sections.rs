//! 备份/恢复的配置段定义。

pub const FORMAT: &str = "lml-tool-backup";
pub const FORMAT_VERSION: u32 = 1;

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
        id: "mirrors",
        label: "镜像",
        root_keys: &["mirrors"],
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
        id: "project_sessions",
        label: "项目会话预设",
        root_keys: &["project_sessions"],
    },
    BackupSectionDef {
        id: "environment_scenes",
        label: "环境场景与工作模式",
        root_keys: &["environment_scenes"],
    },
    BackupSectionDef {
        id: "other",
        label: "其他扩展配置",
        root_keys: &[],
    },
];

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
