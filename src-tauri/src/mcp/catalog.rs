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

// IDs, category membership and display metadata are generated together.
macro_rules! tool_catalog {
    ($($ids:ident: ($category:literal, $label:literal) => [
        $(($id:literal, $name:literal, $description:literal)),* $(,)?
    ]),* $(,)?) => {
        #[cfg(test)]
        pub const ALL_MCP_TOOL_IDS: &[&str] = &[$($($id),*),*];
        const SPECS: &[ToolSpec] = &[$($(ToolSpec {
            id: $id,
            category_id: $category,
            category_label: $label,
            ui_name: $name,
            description: $description,
        }),*),*];
        $(#[allow(dead_code)]
        pub fn $ids() -> &'static [&'static str] { &[$($id),*] })*
    };
}

tool_catalog! {
    ec2_tool_ids: ("ec2", "EC2") => [
        ("ec2_list_tenants", "列租户", "列出配置中的租户，用于后续指定 tenant_id"),
        ("ec2_list_instances", "列实例", "列出指定租户下的实例状态、类型、IP"),
        ("ec2_start_instance", "开机", "启动指定 EC2 实例"),
        ("ec2_stop_instance", "关机", "停止实例，可选强制"),
        ("ec2_reboot_instance", "重启", "重启指定 EC2 实例"),
    ],
    network_tool_ids: ("network", "网卡") => [
        ("network_list_interfaces", "列网卡", "本机网卡接口名称列表"),
        ("network_list_profiles", "列 profile", "网络配置 profile（config.toml [network]）"),
        ("network_apply_profile", "应用 profile", "应用指定 profile 到指定网卡"),
    ],
    proxy_tool_ids: ("proxy", "代理") => [
        ("proxy_list_profiles", "列 profile", "代理配置 profile（config.toml [proxy]）"),
        ("proxy_apply", "应用代理", "应用指定代理与排除 profile（Windows）"),
        ("proxy_disable", "关闭代理", "关闭系统代理"),
        ("proxy_get_state", "当前状态", "获取当前系统代理状态"),
    ],
    env_tool_ids: ("env", "环境变量") => [
        ("env_list_profiles", "列 profile", "列出各包管理器的环境变量 profile（config.toml [env]）"),
        ("env_get_state", "当前状态", "获取各管理器当前生效的环境变量状态"),
        ("env_apply_profile", "应用 profile", "将指定 profile 写入 Windows 用户环境变量"),
    ],
    toolchain_tool_ids: ("toolchain", "工具链") => [
        ("toolchain_node_detect", "检测 Node 生态", "检测 node/npm/pnpm 版本与 npm registry 溯源"),
        ("toolchain_python_detect", "检测 Python 生态", "检测 python/pip/uv 与 PyPI 镜像溯源"),
        ("toolchain_bun_detect", "检测 Bun 生态", "检测 bun/bunx 版本与 registry 溯源"),
        ("toolchain_git_detect", "检测 Git 工具链", "检测 git/gh 版本、身份与 SSH 公钥"),
        ("toolchain_install", "安装工具", "白名单安装 pnpm/corepack/uv（需 confirm: true）"),
        ("toolchain_nvm_list", "nvm 列表", "列出 nvm-windows 已安装 Node 版本与当前版本"),
        ("toolchain_nvm_use", "nvm 切换", "受控执行 nvm use（需 confirm: true）"),
    ],
    sources_tool_ids: ("sources", "软件源") => [
        ("sources_scan", "扫描软件源", "读取各开发工具当前的软件源地址与配置层"),
        ("sources_preview", "预览修改", "预览一次软件源写入，返回令牌与逐层修改前后"),
        ("sources_apply", "应用修改", "应用预览令牌，写入前备份并做并发校验"),
        ("sources_backups", "列出备份", "列出本机软件源配置备份"),
        ("sources_restore", "从备份恢复", "从指定备份恢复软件源配置"),
    ],
}

pub fn tool_specs() -> &'static [ToolSpec] {
    SPECS
}

pub fn input_schema_for(id: &str) -> Value {
    match id {
        "toolchain_node_detect"
        | "toolchain_python_detect"
        | "toolchain_git_detect"
        | "toolchain_bun_detect"
        | "sources_scan" => {
            json!({"type": "object", "properties": {"project_dir": {"type": "string", "description": "可选项目目录"}}, "required": []})
        }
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
        "sources_backups" => json!({"type": "object", "properties": {}, "required": []}),
        "sources_preview" => {
            json!({"type": "object", "properties": {"source": {"type": "string", "description": "软件源 ID，例如 npm、pip、uv、rustup、cargo、go、bun、nvm、corepack"}, "layers": {"type": "array", "items": {"type": "string", "enum": ["file", "env"]}}, "value": {"type": "string", "description": "新的地址"}}, "required": ["source", "layers", "value"]})
        }
        "sources_apply" => {
            json!({"type": "object", "properties": {"token": {"type": "string", "description": "sources_preview 返回的令牌"}}, "required": ["token"]})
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
        "sources_restore" => {
            json!({"type": "object", "properties": {"backup_id": {"type": "string"}}, "required": ["backup_id"]})
        }
        _ => json!({"type": "object", "properties": {}, "required": []}),
    }
}

#[derive(Debug, Serialize, specta::Type)]
pub struct McpToolCategory {
    pub id: String,
    pub label: String,
    pub tools: Vec<McpToolItem>,
}

#[derive(Debug, Serialize, specta::Type)]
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
            + sources_tool_ids().len();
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
        for id in sources_tool_ids() {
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
