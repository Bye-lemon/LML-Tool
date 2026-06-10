# lml-tool

个人工具箱：基于 **Tauri 2** 的 Windows 桌面端（**官方仅支持 Windows**），提供 **EC2** 管理、**网络** profile 切换、**网页导航** 等功能。配置统一存放在 `~/.lml-tool/`。

**本仓库以根目录为主入口**，克隆后从根目录阅读文档与执行开发/构建命令。

## 快速开始

### 前置要求

- [Node.js](https://nodejs.org/)（建议 18+）
- [Rust](https://www.rust-lang.org/tools/install)
- [Tauri 依赖](https://v2.tauri.app/start/prerequisites/)（如 Windows 上需 WebView2）

### 开发运行

在**项目根目录**执行：

```powershell
npm install
npm run tauri dev
```

首次会编译 Rust 并启动前端开发服务器；修改前端会热更新，修改 Rust 后需重新运行上述命令。

### 测试

```powershell
npm test
cd src-tauri; cargo test --lib
```

### 构建安装包（含 Windows 可安装包）

在**项目根目录**执行：

```powershell
npm run tauri build
```

构建完成后，Windows 可安装包与可执行文件位于 **`src-tauri/target/release/bundle/`**：

| 类型 | 路径 | 说明 |
|------|------|------|
| **NSIS 安装程序** | `bundle/nsis/lml-tool_0.2.0_x64-setup.exe` | 推荐：双击即可安装，带开始菜单快捷方式与卸载项 |
| **MSI 安装程序** | `bundle/msi/lml-tool_0.2.0_x64_en-US.msi` | 企业/组策略部署用（需在 Windows 上构建） |
| **免安装 exe** | `release/lml-tool.exe` | 单文件，可直接运行，不写入注册表 |

将 `nsis` 目录下的 `*-setup.exe` 分发给用户即可在 Windows 上安装使用。首次构建会编译 Rust 与前端，耗时较长。

## CLI 使用

从源码直接运行 CLI（在项目根目录）：

```powershell
cargo run --manifest-path src-tauri/Cargo.toml --bin lml-tool -- --help
```

常用命令示例：

```powershell
# EC2
lml-tool ec2 list-tenants
lml-tool ec2 list-instances --tenant tenant-dev
lml-tool ec2 start --tenant tenant-dev --instance i-0123456789

# 网络
lml-tool network interfaces
lml-tool network profiles
lml-tool network apply --profile office --interface "Ethernet"

# 代理
lml-tool proxy profiles
lml-tool proxy apply --profile corp
lml-tool proxy state

# 配置
lml-tool config path
lml-tool config init
```

可选参数：

- `--json`：以 JSON 输出结果，便于脚本调用

### Windows 安装后 PATH 说明

- 使用 **NSIS** 安装程序安装后，会在安装目录生成 `lml-tool.exe`（CLI 入口），并**自动**将安装目录写入当前用户 `PATH`；卸载时会移除该条目。
- 使用 **MSI**（WiX）安装程序安装后，安装目录同样包含 `lml-tool.exe`，但**默认不会**写入 `PATH`；请手动将安装目录加入环境变量，或直接使用安装目录下的完整路径调用。
- NSIS 安装后需新开一个终端窗口，`lml-tool` 命令才会生效。

## AI 集成

设置页 **AI 集成** 提供 Skill 与 MCP 一键写入，支持 Cursor、Codex、Hermes、Claude Code、Claude Desktop。

### Skill 一键集成

写入 `lml-tool` CLI 使用指引（不含 MCP），帮助 AI 优先通过命令行执行任务：

| 智能体 | 技能路径 |
|--------|----------|
| Cursor | `~/.cursor/skills/lml-cli/SKILL.md`（可用 `/lml-cli` 调用） |
| Codex | `~/.codex/skills/lml-cli/SKILL.md` |
| Hermes | `~/.hermes/skills/lml-cli/SKILL.md` |
| Claude Code | `~/.claude/skills/lml-cli/SKILL.md`（可用 `/lml-cli` 调用） |

### MCP 一键集成

将本机 MCP HTTP 服务写入各智能体配置文件（仅修改 `lml-tool` 条目）：

| 智能体 | 配置文件 |
|--------|----------|
| Cursor | `~/.cursor/mcp.json` |
| Codex | `~/.codex/config.toml` |
| Hermes | `~/.hermes/config.yaml` |
| Claude Code | `~/.claude.json` |
| Claude Desktop | 平台对应 `claude_desktop_config.json` |

集成后请重启或重载对应客户端（Hermes 使用 `/reload-mcp`，Codex 使用 `/mcp` 验证）。

### 界面皮肤

**设置 → 通用 → 界面皮肤** 提供三套可选风格（写入 `[general]` 的 `ui_skin`）：

| ui_skin | 名称 | 说明 |
|---------|------|------|
| `industrial` | 工业默认 | 现有暖石色 + 青绿强调 |
| `neon-shrine` | NEON SHRINE 终端神社 | 日系霓虹赛博（粉/青/鸟居，推荐暗色） |
| `dracula` | Dracula | 经典 Dracula IDE 配色（紫/粉/青，推荐暗色） |

亮暗模式仍由「外观主题」单独控制，皮肤与主题可自由组合。

## 项目结构

| 路径 | 说明 |
|------|------|
| **/**（根目录） | 项目主入口，桌面应用源码即位于根目录 |
| **src/** | 前端（Vite）代码 |
| **src-tauri/** | Tauri 后端（Rust）与配置 |
| **docs/** | 项目规范与配置说明文档 |
| **docs/配置/** | 各子功能配置规范（EC2、网络、导航） |

更多桌面端说明与扩展方式见 **[docs/desktop-development.md](docs/desktop-development.md)**。

## 配置文件

所有配置位于 **`~/.lml-tool/config.toml`**（Windows 为 `%USERPROFILE%\.lml-tool\config.toml`），各功能对应文件内的一个段：

| 功能 | config.toml 段 | 说明 |
|------|----------------|------|
| 通用 / MCP | `[general]` | 关闭行为、自启动、主题模式、界面皮肤、MCP 服务等 |
| 页面自动化 | `[llm]` | OpenAI 兼容 LLM |
| EC2 | `[tenants.*]` | 租户与 AWS 凭证、机器列表 |
| 网络 | `[network.*]` | 网络 profile（DHCP/固定 IP、DNS） |
| 代理 | `[proxy.*]` | 本地代理 profile（仅 Windows） |
| 导航 | `[[nav.groups]]` | 分组与链接 |
| 环境变量 | `[env.*]` | npm/pip/uv/rustup/openai 等 profile |

总览见 **[统一配置说明](docs/配置/config.md)**。

### 敏感凭据存储

以下密钥/Token **以明文**保存在 `%USERPROFILE%\.lml-tool\config.toml`（或各段对应字段）中，**不会**写入 Windows 凭据管理器：

| 类型 | 配置段 / 字段 | 说明 |
|------|----------------|------|
| AWS | `[tenants.*]` | `access_key_id`、`secret_access_key` 等 |
| LLM | `[llm]` | `api_key`（页面自动化） |
| MCP | `[general]` | `mcp_auth_token`；一键集成时也会写入 Cursor/Claude 等客户端配置 |
| 环境变量 | `[env.*]` | 如 OpenAI `api_key` profile |

请勿将 `config.toml` 提交到 Git、上传到公共网盘或与他人共享。本机请限制对 `.lml-tool` 目录的读取权限。

配置格式与字段说明见 **docs/配置/**：

- [统一配置（config.toml）](docs/配置/config.md)
- [EC2 配置规范](docs/配置/ec2.md)
- [网络配置规范](docs/配置/network.md)
- [本地代理配置规范](docs/配置/proxy.md)
- [导航配置规范](docs/配置/nav.md)
- [环境变量配置规范](docs/配置/env.md)
- [通用配置规范](docs/配置/general.md)

## 开发与规范

- 开发流程、目录约定、Tauri 命令与前端调用方式见 **[docs/desktop-development.md](docs/desktop-development.md)**。
- 项目协作与配置约定见 **[docs/项目规范.md](docs/项目规范.md)**。
