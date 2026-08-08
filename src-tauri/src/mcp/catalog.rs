//! MCP 工具元数据单一来源（ID、分类、UI 文案、input schema）。

use serde::Serialize;
use serde_json::{json, Value};

#[derive(Clone, Copy)]
pub struct ToolSpec {
    pub id: &'static str,
    pub category_id: &'static str,
    pub category_label: &'static str,
    pub ui_name: &'static str,
    pub description: &'static str,
}

/// 全部工具 ID（顺序与 `tool_specs()` 一致）
pub const ALL_MCP_TOOL_IDS: &[&str] = &[
    "ec2_list_tenants",
    "ec2_list_instances",
    "ec2_start_instance",
    "ec2_stop_instance",
    "ec2_reboot_instance",
    "network_list_interfaces",
    "network_list_profiles",
    "network_apply_profile",
    "proxy_list_profiles",
    "proxy_apply",
    "proxy_disable",
    "proxy_get_state",
    "env_list_profiles",
    "env_get_state",
    "env_apply_profile",
    "toolchain_node_detect",
    "toolchain_python_detect",
    "toolchain_bun_detect",
    "toolchain_git_detect",
    "toolchain_install",
    "toolchain_nvm_list",
    "toolchain_nvm_use",
    "mirrors_scan",
    "mirrors_config_status",
    "mirrors_apply_preset",
    "mirrors_list_backups",
    "mirrors_restore_backup",
];

#[inline]
pub fn ec2_tool_ids() -> &'static [&'static str] {
    &ALL_MCP_TOOL_IDS[0..5]
}

#[inline]
pub fn network_tool_ids() -> &'static [&'static str] {
    &ALL_MCP_TOOL_IDS[5..8]
}

#[inline]
pub fn proxy_tool_ids() -> &'static [&'static str] {
    &ALL_MCP_TOOL_IDS[8..12]
}

#[inline]
#[allow(dead_code)] // category slice helper; covered by tests / future settings wiring
pub fn env_tool_ids() -> &'static [&'static str] {
    &ALL_MCP_TOOL_IDS[12..15]
}

#[inline]
#[allow(dead_code)] // category slice helper; covered by tests / future settings wiring
pub fn toolchain_tool_ids() -> &'static [&'static str] {
    &ALL_MCP_TOOL_IDS[15..22]
}

#[inline]
#[allow(dead_code)] // category slice helper; covered by tests / future settings wiring
pub fn mirrors_tool_ids() -> &'static [&'static str] {
    &ALL_MCP_TOOL_IDS[22..27]
}

pub fn tool_specs() -> &'static [ToolSpec] {
    const SPECS: &[ToolSpec] = &[
        ToolSpec {
            id: "ec2_list_tenants",
            category_id: "ec2",
            category_label: "EC2",
            ui_name: "列租户",
            description: "列出配置中的租户，用于后续指定 tenant_id",
        },
        ToolSpec {
            id: "ec2_list_instances",
            category_id: "ec2",
            category_label: "EC2",
            ui_name: "列实例",
            description: "列出指定租户下的实例状态、类型、IP",
        },
        ToolSpec {
            id: "ec2_start_instance",
            category_id: "ec2",
            category_label: "EC2",
            ui_name: "开机",
            description: "启动指定 EC2 实例",
        },
        ToolSpec {
            id: "ec2_stop_instance",
            category_id: "ec2",
            category_label: "EC2",
            ui_name: "关机",
            description: "停止实例，可选强制",
        },
        ToolSpec {
            id: "ec2_reboot_instance",
            category_id: "ec2",
            category_label: "EC2",
            ui_name: "重启",
            description: "重启指定 EC2 实例",
        },
        ToolSpec {
            id: "network_list_interfaces",
            category_id: "network",
            category_label: "网卡",
            ui_name: "列网卡",
            description: "本机网卡接口名称列表",
        },
        ToolSpec {
            id: "network_list_profiles",
            category_id: "network",
            category_label: "网卡",
            ui_name: "列 profile",
            description: "网络配置 profile（config.toml [network]）",
        },
        ToolSpec {
            id: "network_apply_profile",
            category_id: "network",
            category_label: "网卡",
            ui_name: "应用 profile",
            description: "应用指定 profile 到指定网卡",
        },
        ToolSpec {
            id: "proxy_list_profiles",
            category_id: "proxy",
            category_label: "代理",
            ui_name: "列 profile",
            description: "代理配置 profile（config.toml [proxy]）",
        },
        ToolSpec {
            id: "proxy_apply",
            category_id: "proxy",
            category_label: "代理",
            ui_name: "应用代理",
            description: "应用指定代理与排除 profile（Windows）",
        },
        ToolSpec {
            id: "proxy_disable",
            category_id: "proxy",
            category_label: "代理",
            ui_name: "关闭代理",
            description: "关闭系统代理",
        },
        ToolSpec {
            id: "proxy_get_state",
            category_id: "proxy",
            category_label: "代理",
            ui_name: "当前状态",
            description: "获取当前系统代理状态",
        },
        ToolSpec {
            id: "env_list_profiles",
            category_id: "env",
            category_label: "环境变量",
            ui_name: "列 profile",
            description: "列出各包管理器的环境变量 profile（config.toml [env]）",
        },
        ToolSpec {
            id: "env_get_state",
            category_id: "env",
            category_label: "环境变量",
            ui_name: "当前状态",
            description: "获取各管理器当前生效的环境变量状态",
        },
        ToolSpec {
            id: "env_apply_profile",
            category_id: "env",
            category_label: "环境变量",
            ui_name: "应用 profile",
            description: "将指定 profile 写入 Windows 用户环境变量",
        },
        ToolSpec {
            id: "toolchain_node_detect",
            category_id: "toolchain",
            category_label: "工具链",
            ui_name: "检测 Node 生态",
            description: "检测 node/npm/pnpm 版本与 npm registry 溯源",
        },
        ToolSpec {
            id: "toolchain_python_detect",
            category_id: "toolchain",
            category_label: "工具链",
            ui_name: "检测 Python 生态",
            description: "检测 python/pip/uv 与 PyPI 镜像溯源",
        },
        ToolSpec {
            id: "toolchain_bun_detect",
            category_id: "toolchain",
            category_label: "工具链",
            ui_name: "检测 Bun 生态",
            description: "检测 bun/bunx 版本与 registry 溯源",
        },
        ToolSpec {
            id: "toolchain_git_detect",
            category_id: "toolchain",
            category_label: "工具链",
            ui_name: "检测 Git 工具链",
            description: "检测 git/gh 版本、身份与 SSH 公钥",
        },
        ToolSpec {
            id: "toolchain_install",
            category_id: "toolchain",
            category_label: "工具链",
            ui_name: "安装工具",
            description: "白名单安装 pnpm/corepack/uv（需 confirm: true）",
        },
        ToolSpec {
            id: "toolchain_nvm_list",
            category_id: "toolchain",
            category_label: "工具链",
            ui_name: "nvm 列表",
            description: "列出 nvm-windows 已安装 Node 版本与当前版本",
        },
        ToolSpec {
            id: "toolchain_nvm_use",
            category_id: "toolchain",
            category_label: "工具链",
            ui_name: "nvm 切换",
            description: "受控执行 nvm use（需 confirm: true）",
        },
        ToolSpec {
            id: "mirrors_scan",
            category_id: "mirrors",
            category_label: "镜像",
            ui_name: "扫描镜像",
            description: "聚合各生态当前镜像与漂移状态",
        },
        ToolSpec {
            id: "mirrors_config_status",
            category_id: "mirrors",
            category_label: "镜像",
            ui_name: "配置完整性",
            description: "检测 config.toml 镜像相关段是否齐全",
        },
        ToolSpec {
            id: "mirrors_apply_preset",
            category_id: "mirrors",
            category_label: "镜像",
            ui_name: "应用 preset",
            description: "应用镜像 preset（env/file/both）",
        },
        ToolSpec {
            id: "mirrors_list_backups",
            category_id: "mirrors",
            category_label: "镜像",
            ui_name: "列出备份",
            description: "列出 ~/.lml-tool/backups 中的镜像配置备份",
        },
        ToolSpec {
            id: "mirrors_restore_backup",
            category_id: "mirrors",
            category_label: "镜像",
            ui_name: "恢复备份",
            description: "从 ~/.lml-tool/backups 恢复配置文件",
        },
    ];
    SPECS
}

pub fn input_schema_for(id: &str) -> Value {
    match id {
        "ec2_list_tenants" => json!({"type": "object", "properties": {}, "required": []}),
        "ec2_list_instances" => {
            json!({"type": "object", "properties": {"tenant_id": {"type": "string", "description": "租户 ID"}}, "required": ["tenant_id"]})
        }
        "ec2_start_instance" | "ec2_reboot_instance" => {
            json!({"type": "object", "properties": {"tenant_id": {"type": "string"}, "instance_id": {"type": "string"}}, "required": ["tenant_id", "instance_id"]})
        }
        "ec2_stop_instance" => {
            json!({"type": "object", "properties": {"tenant_id": {"type": "string"}, "instance_id": {"type": "string"}, "force": {"type": "boolean", "default": false}}, "required": ["tenant_id", "instance_id"]})
        }
        "network_list_interfaces"
        | "network_list_profiles"
        | "proxy_list_profiles"
        | "proxy_disable"
        | "proxy_get_state"
        | "env_list_profiles" => {
            json!({"type": "object", "properties": {}, "required": []})
        }
        "network_apply_profile" => {
            json!({"type": "object", "properties": {"profile_id": {"type": "string"}, "interface": {"type": "string", "description": "网卡名称"}}, "required": ["profile_id", "interface"]})
        }
        "proxy_apply" => {
            json!({"type": "object", "properties": {"server_profile_id": {"type": "string"}, "bypass_profile_ids": {"type": "array", "items": {"type": "string"}}, "bypass_local": {"type": "boolean"}}, "required": ["server_profile_id", "bypass_profile_ids"]})
        }
        "env_get_state" => {
            json!({"type": "object", "properties": {"manager": {"type": "string", "description": "可选：npm|pip|uv|rustup|openai"}}, "required": []})
        }
        "env_apply_profile" => {
            json!({"type": "object", "properties": {"manager": {"type": "string"}, "profile_id": {"type": "string"}}, "required": ["manager", "profile_id"]})
        }
        "toolchain_node_detect" => {
            json!({"type": "object", "properties": {"project_dir": {"type": "string", "description": "可选项目目录"}}, "required": []})
        }
        "toolchain_python_detect" | "toolchain_git_detect" => {
            json!({"type": "object", "properties": {"project_dir": {"type": "string", "description": "可选项目目录"}}, "required": []})
        }
        "mirrors_scan" => {
            json!({"type": "object", "properties": {"project_dir": {"type": "string", "description": "可选项目目录"}}, "required": []})
        }
        "mirrors_config_status" => {
            json!({"type": "object", "properties": {}, "required": []})
        }
        "mirrors_list_backups" => {
            json!({"type": "object", "properties": {"ecosystem": {"type": "string", "description": "可选：npmrc|pip|uv|bunfig|maven|gradle|cargo"}}, "required": []})
        }
        "toolchain_bun_detect" => {
            json!({"type": "object", "properties": {"project_dir": {"type": "string", "description": "可选项目目录"}}, "required": []})
        }
        "toolchain_install" => {
            json!({"type": "object", "properties": {"ecosystem": {"type": "string", "enum": ["node", "python"]}, "tool": {"type": "string"}, "confirm": {"type": "boolean"}}, "required": ["ecosystem", "tool", "confirm"]})
        }
        "toolchain_nvm_list" => {
            json!({"type": "object", "properties": {}, "required": []})
        }
        "toolchain_nvm_use" => {
            json!({"type": "object", "properties": {"version": {"type": "string"}, "confirm": {"type": "boolean"}}, "required": ["version", "confirm"]})
        }
        "mirrors_apply_preset" => {
            json!({"type": "object", "properties": {"ecosystem": {"type": "string"}, "preset_id": {"type": "string"}, "scope": {"type": "string", "enum": ["env", "file", "both"]}}, "required": ["ecosystem", "preset_id"]})
        }
        "mirrors_restore_backup" => {
            json!({"type": "object", "properties": {"backup_id": {"type": "string"}}, "required": ["backup_id"]})
        }
        _ => json!({"type": "object", "properties": {}, "required": []}),
    }
}

#[derive(Debug, Serialize)]
pub struct McpToolCategory {
    pub id: String,
    pub label: String,
    pub tools: Vec<McpToolItem>,
}

#[derive(Debug, Serialize)]
pub struct McpToolItem {
    pub id: String,
    pub name: String,
    pub description: String,
}

/// 供设置页 MCP 工具分类 tab 渲染
pub fn tool_categories_for_ui() -> Vec<McpToolCategory> {
    let mut categories: Vec<McpToolCategory> = Vec::new();
    for spec in tool_specs() {
        let entry = categories.iter_mut().find(|c| c.id == spec.category_id);
        let item = McpToolItem {
            id: spec.id.to_string(),
            name: spec.ui_name.to_string(),
            description: spec.description.to_string(),
        };
        match entry {
            Some(cat) => cat.tools.push(item),
            None => categories.push(McpToolCategory {
                id: spec.category_id.to_string(),
                label: spec.category_label.to_string(),
                tools: vec![item],
            }),
        }
    }
    categories
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn specs_align_with_all_tool_ids() {
        let specs = tool_specs();
        assert_eq!(specs.len(), ALL_MCP_TOOL_IDS.len());
        for (spec, id) in specs.iter().zip(ALL_MCP_TOOL_IDS.iter()) {
            assert_eq!(spec.id, *id);
        }
    }

    #[test]
    fn category_slices_cover_all_tool_ids() {
        let n = ec2_tool_ids().len()
            + network_tool_ids().len()
            + proxy_tool_ids().len()
            + env_tool_ids().len()
            + toolchain_tool_ids().len()
            + mirrors_tool_ids().len();
        assert_eq!(n, ALL_MCP_TOOL_IDS.len());
        let mut i = 0;
        for id in ec2_tool_ids() {
            assert_eq!(ALL_MCP_TOOL_IDS[i], *id);
            i += 1;
        }
        for id in network_tool_ids() {
            assert_eq!(ALL_MCP_TOOL_IDS[i], *id);
            i += 1;
        }
        for id in proxy_tool_ids() {
            assert_eq!(ALL_MCP_TOOL_IDS[i], *id);
            i += 1;
        }
        for id in env_tool_ids() {
            assert_eq!(ALL_MCP_TOOL_IDS[i], *id);
            i += 1;
        }
        for id in toolchain_tool_ids() {
            assert_eq!(ALL_MCP_TOOL_IDS[i], *id);
            i += 1;
        }
        for id in mirrors_tool_ids() {
            assert_eq!(ALL_MCP_TOOL_IDS[i], *id);
            i += 1;
        }
    }

    #[test]
    fn every_tool_has_input_schema() {
        for id in ALL_MCP_TOOL_IDS {
            let schema = input_schema_for(id);
            assert!(schema.is_object(), "schema for {id}");
        }
    }
}
