# 统一配置文件（config.toml）

配置文件路径：**`~/.lml-tool/config.toml`**（Windows 为 `%USERPROFILE%\.lml-tool\config.toml`）。

应用配置与用户预设合并于**单一文件** `config.toml`，便于备份与版本管理。既有受保护的敏感值保存在 Windows 凭据管理器；软件源、下载代理、NLP 缓存目录和项目会话从旧 JSON 自动迁入，规则见 [应用配置统一存储](application-config.md)。

## 文件结构概览

| 配置段           | 原独立文件     | 说明                                        |
| ---------------- | -------------- | ------------------------------------------- |
| `[general]`      | general.toml   | 关闭行为、自启动、主题、MCP、在线导航镜像等 |
| `[llm]`          | llm.toml       | 页面自动化 LLM（OpenAI 兼容）               |
| `[tenants.*]`    | ec2.toml       | EC2 租户与机器                              |
| `[[nav.groups]]` | nav.toml       | 网页导航分组与链接                          |
| `[network.*]`    | network.toml   | 网络 profile                                |
| `[proxy.*]`      | proxy.toml     | 本地代理 profile（Windows）                 |
| `[env.*]`        | env.toml       | 用户级环境变量 profile                      |
| `[mirrors.*]`    | mirrors.toml   | 镜像偏好                                    |
| `[image_gen.*]`  | image-gen.toml | 图片生成服务                                |
| `[toolchain.*]`  | —              | 工具链偏好                                  |

各段的字段含义见 `docs/配置/` 下对应文档（路径已更新为「config.toml 中的某段」）。

## 编辑方式

- **各工具的管理子页**：按模块编辑对应片段（保存时自动合并进 config.toml，不会覆盖其他段）。
- **设置 → 诊断与日志 → 高级 → 编辑完整配置**：TOML 模式编辑整文件（保存会覆盖全部段，请谨慎）。
- **环境变量 → 项目管理**：自定义 env 项目（变量列表、凭据管理器标记）。
- **环境变量 → Profile 管理**：各项目 Profile 取值。
- **设置 → 通用 / AI 与集成 → MCP 服务**：写入 `[general]` 段。
- **设置 → AI 与集成 → 页面自动化**：写入 `[llm]` 段。

## 初始化

```bash
lml-tool config init
```

或在应用内触发配置目录初始化，将创建带默认注释与示例段的 `config.toml`。

## 敏感信息（凭据管理器）

以下字段保存时**不会**以明文写入 `config.toml`，而是存入系统凭据库（Windows：**凭据管理器**，服务名 `lml-tool`）：

| 类型     | 配置位置                                                                  |
| -------- | ------------------------------------------------------------------------- |
| EC2      | `[tenants.*.aws]` 的 `secret_access_key`、`session_token`                 |
| LLM      | `[llm]` 的 `api_key`                                                      |
| MCP      | `[general]` 的 `mcp_auth_token`                                           |
| 环境变量 | OpenAI `api_key`、自定义项目 `secret_vars` 中的变量（未指定时按命名规则） |

设置页编辑时可在表单中查看/修改密钥（从凭据库加载）；磁盘上的 TOML 对应字段为空字符串。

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

## 加密备份（.lml-backup）

可将配置（**含凭据管理器中的密钥**）导出为单文件加密备份，便于迁移或灾备。

- **设置 → 备份与恢复**：图形界面导出 / 预览 / 导入。
- **CLI**：

```bash
# 导出（密码可用环境变量 LML_BACKUP_PASSWORD）
lml-tool config export --path ./backup.lml-backup --password 'your-password'
lml-tool config export --path ./backup.lml-backup --sections llm,general

# 预览
lml-tool config preview --path ./backup.lml-backup --password 'your-password'

# 导入（默认 merge：按段覆盖；replace：仅保留所选段）
lml-tool config import --path ./backup.lml-backup --password 'your-password'
lml-tool config import --path ./backup.lml-backup --mode replace --sections llm
```

| 项         | 说明                                                                 |
| ---------- | -------------------------------------------------------------------- |
| 格式       | JSON 外壳 + Argon2id 派生密钥 + AES-256-GCM                          |
| 配置段     | `general`、`llm`、`ec2`（tenants）、`nav`、`network`、`proxy`、`env` |
| 导入默认   | **merge**：保留未导入段，覆盖所选顶层 key                            |
| 导入前备份 | 自动写入 `~/.lml-tool/backups/pre-import-*.lml-backup`（同密码）     |

导入后密钥会重新写入系统凭据库，磁盘上的 `config.toml` 仍不含明文密钥。
