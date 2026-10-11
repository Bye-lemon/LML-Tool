# lml-tool

个人工具箱：基于 **Tauri 2** 的 Windows 桌面端（**官方仅支持 Windows**），提供 **EC2** 管理、**网络** profile 切换、**网页导航** 等功能。配置统一存放在 `~/.lml-tool/`。

**本仓库以根目录为主入口**，克隆后从根目录阅读文档与执行开发/构建命令。

## 桌面架构

以 React + Tauri 2 为唯一桌面主线。系统管理由 Rust 直接调用 Windows API、COM/WMI 和注册表；工具链命令保留 Git、npm、uv 等官方入口。实现边界与验证说明见 [Windows 系统接口](docs/windows-system-api.md)。

## 快速开始

### Windows 下载与安装

当前源码版本为 **3.0.13**。下表的公开发布与下载状态沿用 **2026-10-10** 的核查记录：

| 状态               | 版本                                                                     | 说明                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 当前源码           | `3.0.13`                                                                 | `package.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 的版本一致；不代表安装包已发布                                           |
| 最新已发布版本     | [`v0.2.9`](https://github.com/Bye-lemon/lml-tookits/releases/tag/v0.2.9) | 2026-08-09 发布，提供下列 Windows x64 安装包                                                                                                   |
| 尚未发布的源码版本 | `v3.0.8`                                                                 | [2026-09-30 的 Release 工作流失败](https://github.com/Bye-lemon/lml-tookits/actions/runs/36739259537)，截至上述日期没有已发布的 Windows 安装包 |

- [下载 v0.2.9 NSIS 安装程序：lml-tool_0.2.9_x64-setup.exe](https://github.com/Bye-lemon/lml-tookits/releases/download/v0.2.9/lml-tool_0.2.9_x64-setup.exe)：双击安装。
- [下载 v0.2.9 MSI 安装程序：lml-tool_0.2.9_x64_zh-CN.msi](https://github.com/Bye-lemon/lml-tookits/releases/download/v0.2.9/lml-tool_0.2.9_x64_zh-CN.msi)：用于 Windows Installer 部署。

以上链接对应已发布 Release 的实际附件。仓库当前为私有仓库，下载需要登录具有仓库访问权限的 GitHub 账号。后续版本请从 [Releases](https://github.com/Bye-lemon/lml-tookits/releases) 的已发布条目及其 Assets 获取；源码标签、工作流运行和草稿 Release 都不等于已发布版本。旧版安装包不包含当前源码的全部功能，下文功能说明以当前源码为准。

无需自行构建即可安装已发布版本；需要运行当前源码时，请按下列步骤开发或构建。

### 前置要求

- [Node.js](https://nodejs.org/)（22.12.0 或更新版本；Vite 8 / Vitest 5 工具链要求）
- [Rust](https://www.rust-lang.org/tools/install)
- [Tauri 依赖](https://v2.tauri.app/start/prerequisites/)（如 Windows 上需 WebView2）

### 开发运行

在**项目根目录**执行：

```powershell
npm install
npm run tauri:dev
```

开发模式使用 `tauri.dev.conf.json` 放宽 CSP（Vite HMR）；生产构建使用 `tauri.conf.json` 中的严格 CSP。

依赖升级后的配置与开发约定见 [依赖迁移与开发约定](docs/dependency-migration.md)。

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

构建成功后，产物位于以下目录（路径相对于仓库根目录）：

| 类型               | 路径                                            | 说明                                     |
| ------------------ | ----------------------------------------------- | ---------------------------------------- |
| **NSIS 安装程序**  | `src-tauri/target/release/bundle/nsis/`         | 双击安装，带开始菜单快捷方式与卸载项     |
| **MSI 安装程序**   | `src-tauri/target/release/bundle/msi/`          | Windows Installer 部署用                 |
| **桌面可执行文件** | `src-tauri/target/release/lml-tool-desktop.exe` | 本地构建产物；分发时需核对运行依赖与资源 |

当前 Tauri 配置的产品名为「英平的工具箱」。未来 Windows x64 构建的预期命名模式为 `英平的工具箱_<版本>_x64-setup.exe` 和 `英平的工具箱_<版本>_x64_zh-CN.msi`；这些是命名预期，不是已存在的下载附件。最终文件名以成功构建后的目录内容和已发布 Release 的 Assets 为准，不应通过替换旧版下载链接中的版本或产品名来推测新链接。

本地构建不会自动发布到 GitHub。首次构建会编译 Rust 与前端，耗时较长。发布流程与验收边界见 [Windows 安装与更新](docs/windows-release.md)。

## 日常工作台

首页为日常工作台，展示环境摘要、日期时间、最近操作，并提供工作模式和居家模式切换。模式可组合环境变量、镜像源、Windows 系统代理及 IP / DNS；首次确认后可记住配置用于一键切换。详见 [工作台与环境模式](docs/workbench-home.md)。

## 代码量统计

桌面端 **工具 → 代码量统计** 使用内嵌 tokei 提供语言/文件明细、分布图及 CSV/JSON 导出，详见 [代码量统计说明](docs/code-stats.md)。

## 字体排版实验室

桌面端 **视觉工具箱 → 字体排版实验室** 支持搜索并选择 Windows 系统字体，或导入 TTF / OTF / TTC / OTC / WOFF / WOFF2。查看字符覆盖、字形数量、文件大小与升降部度量，组合 CJK 和西文字体，调整基线、字面高度、字号比例与偏移，并导出 SVG、PNG、度量 JSON 和 Pillow / OpenCV 复现脚本。详见 [需求调研与实现说明](docs/font-lab-research-and-design.md)。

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
- 使用 **MSI**（WiX）安装程序安装后，安装目录同样包含 `lml-tool.exe`；安装向导在「选择安装目录」之后提供**可选**步骤「将安装目录添加到 PATH」（默认不勾选）。静默安装可通过 `ADDCLIINSTALLDIRTOPATH=1` 启用。
- 新开终端后 `lml-tool` 命令才会生效。

## AI 集成

设置页 **AI 集成** 提供 Skill 与 MCP 一键写入，支持 Cursor、Codex、Hermes、Claude Code、Claude Desktop。

### Skill 一键集成

写入 `lml-tool` CLI 使用指引（不含 MCP），帮助 AI 优先通过命令行执行任务：

| 智能体      | 技能路径                                                    |
| ----------- | ----------------------------------------------------------- |
| Cursor      | `~/.cursor/skills/lml-cli/SKILL.md`（可用 `/lml-cli` 调用） |
| Codex       | `~/.codex/skills/lml-cli/SKILL.md`                          |
| Hermes      | `~/.hermes/skills/lml-cli/SKILL.md`                         |
| Claude Code | `~/.claude/skills/lml-cli/SKILL.md`（可用 `/lml-cli` 调用） |

### MCP 一键集成

将本机 MCP HTTP 服务写入各智能体配置文件（仅修改 `lml-tool` 条目）：

| 智能体         | 配置文件                              |
| -------------- | ------------------------------------- |
| Cursor         | `~/.cursor/mcp.json`                  |
| Codex          | `~/.codex/config.toml`                |
| Hermes         | `~/.hermes/config.yaml`               |
| Claude Code    | `~/.claude.json`                      |
| Claude Desktop | 平台对应 `claude_desktop_config.json` |

集成后请重启或重载对应客户端（Hermes 使用 `/reload-mcp`，Codex 使用 `/mcp` 验证）。

### 外观主题

应用采用 [Vercel Geist](https://vercel.com/design) 设计系统，通过 CSS 变量（`--background`、`--primary` 等）实现。亮暗模式在 **设置 → 通用 → 外观主题** 中切换。详见 [docs/design-spec.md](docs/design-spec.md)。

## 项目结构

| 路径            | 说明                                 |
| --------------- | ------------------------------------ |
| **/**（根目录） | 项目主入口，桌面应用源码即位于根目录 |
| **src/**        | 前端（Vite）代码                     |
| **src-tauri/**  | Tauri 后端（Rust）与配置             |
| **docs/**       | 项目规范与配置说明文档               |
| **docs/配置/**  | 各子功能配置规范（EC2、网络、导航）  |

更多桌面端说明与扩展方式见 **[docs/desktop-development.md](docs/desktop-development.md)**。

## 配置文件

所有配置位于 **`~/.lml-tool/config.toml`**（Windows 为 `%USERPROFILE%\.lml-tool\config.toml`），各功能对应文件内的一个段：

| 功能         | config.toml 段          | 说明                                   |
| ------------ | ----------------------- | -------------------------------------- |
| 通用 / MCP   | `[general]`             | 关闭行为、自启动、主题模式、MCP 服务等 |
| 页面自动化   | `[llm]`                 | OpenAI 兼容 LLM                        |
| EC2          | `[tenants.*]`           | 租户与 AWS 凭证、机器列表              |
| 网络         | `[network.*]`           | 网络 profile（DHCP/固定 IP、DNS）      |
| 代理         | `[proxy.*]`             | 本地代理 profile（仅 Windows）         |
| 导航         | `[[nav.groups]]`        | 分组与链接                             |
| 环境变量     | `[env.*]`               | npm/pip/uv/rustup/openai 等 profile    |
| 自定义软件源 | `[development_sources]` | 命名镜像库                             |
| 应用下载代理 | `[network_proxy]`       | 下载请求的代理设置                     |
| NLP 缓存目录 | `[nlp_cache]`           | 缓存位置                               |
| 项目会话预设 | `[[project_sessions]]`  | 项目目录、命令与环境变量               |

总览见 **[统一配置说明](docs/配置/config.md)**，旧 JSON 迁移规则见 **[应用配置统一存储](docs/配置/application-config.md)**。

### 敏感凭据存储

以下密钥/Token 保存时写入 **Windows 凭据管理器**（服务名 `lml-tool`），`config.toml` 中对应字段为**空字符串**：

| 类型     | 配置段 / 字段 | 说明                                                            |
| -------- | ------------- | --------------------------------------------------------------- |
| AWS      | `[tenants.*]` | `secret_access_key`、`session_token`                            |
| LLM      | `[llm]`       | `api_key`（页面自动化）                                         |
| MCP      | `[general]`   | `mcp_auth_token`；一键集成时也会写入 Cursor/Claude 等客户端配置 |
| 环境变量 | `[env.*]`     | OpenAI `api_key`、自定义项目 `secret_vars` 中的变量             |

`access_key_id` 等非密钥字段仍保存在 TOML 中。详见 [统一配置说明](docs/配置/config.md#敏感信息凭据管理器)。

请勿将含密钥的备份或导出的配置文件提交到 Git。本机请限制对 `.lml-tool` 目录的读取权限。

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

存储占用分析、缓存优化和数据目录迁移见 [存储管理](docs/storage-management.md)。
