# 统一配置文件（config.toml）

配置文件路径：**`~/.lml-tool/config.toml`**（Windows 为 `%USERPROFILE%\.lml-tool\config.toml`）。

所有用户配置合并于**单一文件** `config.toml`，便于备份与版本管理。

## 文件结构概览

| 配置段 | 原独立文件 | 说明 |
|--------|-----------|------|
| `[general]` | general.toml | 关闭行为、自启动、主题、MCP、在线导航镜像等 |
| `[llm]` | llm.toml | 页面自动化 LLM（OpenAI 兼容） |
| `[tenants.*]` | ec2.toml | EC2 租户与机器 |
| `[[nav.groups]]` | nav.toml | 网页导航分组与链接 |
| `[network.*]` | network.toml | 网络 profile |
| `[proxy.*]` | proxy.toml | 本地代理 profile（Windows） |
| `[env.*]` | env.toml | 用户级环境变量 profile |

各段的字段含义见 `docs/配置/` 下对应文档（路径已更新为「config.toml 中的某段」）。

## 编辑方式

- **设置 → 配置文件管理**：按模块编辑对应片段（保存时自动合并进 config.toml，不会覆盖其他段）。
- **设置 → 配置文件管理 → 完整配置**：Raw 模式编辑整文件（保存会覆盖全部段，请谨慎）。
- **设置 → 通用 / MCP**：写入 `[general]` 段。
- **设置 → 通用 → 页面自动化 LLM**：写入 `[llm]` 段。

## 初始化

```bash
lml-tool config init
```

或在应用内触发配置目录初始化，将创建带默认注释与示例段的 `config.toml`。

## 示例（节选）

```toml
[general]
close_behavior = "to_tray"
mcp_enabled = false
mcp_port = 12806

[llm]
base_url = ""
api_key = ""
model = ""

[tenants.default.aws]
alias = "默认"
region = "us-east-1"
access_key_id = "YOUR_ACCESS_KEY"
secret_access_key = "YOUR_SECRET_KEY"

[[nav.groups]]
name = "常用"
[[nav.groups.links]]
label = "Google"
url = "https://www.google.com"

[network.profiles.dhcp]
name = "自动获取 IP"
mode = "dhcp"
dns = "auto"

[proxy]
default_profile = "clash"

[proxy.profiles.clash]
name = "Clash 本地"
server = "127.0.0.1:7890"

[env.npm]
active = "npmmirror"
```

完整默认模板见应用内「完整配置 → 用默认模板创建」或 `lml-tool config init`。
