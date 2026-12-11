<p align="center">
  <img src="./assets/readme/banner.svg" width="100%" alt="英平的工具箱 · lml-tool：集中管理 Windows 开发环境、模型资产与分析工具，提供桌面和 CLI 入口。">
</p>

<h1 align="center">英平的工具箱 · lml-tool</h1>

<p align="center">在一个 Windows 工作台中管理开发环境、模型资产，分析文本与图像，并提供智能输入。</p>

<p align="center">
  <a href="#开始使用">开始使用</a> ·
  <a href="#主要工作区">主要工作区</a> ·
  <a href="#命令行与-ai-集成">CLI 与 AI 集成</a> ·
  <a href="#开发与构建">开发与构建</a> ·
  <a href="#文档索引">文档索引</a>
</p>

**仅支持 Windows。** 桌面端采用 Tauri 2 + React，界面遵循 Windows 11 Fluent，支持原生 Mica、深浅主题、系统强调色与高对比度。配置目录为 `%USERPROFILE%\.lml-tool\`。

## 主要工作区

### 环境与系统

在工作台切换工作 / 居家模式，将环境变量、软件镜像源、系统代理和 IP / DNS 组合为一套配置。管理 EC2 实例、网络配置、端口和开发工具链，也可按分组维护常用网页导航。

切换模式会修改所选系统配置；更改 IP 或 DNS 可能中断网络连接。首次使用请先检查模式中的项目与参数。见 [工作台与环境模式](docs/workbench-home.md)、[Windows 系统接口](docs/windows-system-api.md)。

### 资产中心

集中管理模型仓库、Tokenizer 与 Embedding 缓存、容器镜像、商店软件和素材搜索。模型文件支持选择下载、进度查看与校验；NLP 实验从已有缓存中选择资源。显存估算只读取 Safetensors 头部、GGUF 元数据或 ONNX 图结构，估算权重、KV 缓存与运行时开销；支持远程仓库与本地目录，可按 vLLM / SGLang 与张量并行估算缓存，不下载权重。

Ollama Library 模型和公开容器镜像可直接从 Registry 下载，无需本机 Ollama 或容器服务。容器镜像保存为 OCI archive，不自动导入或启动容器；模型下载完成也不等于具备推理兼容性。见 [模型仓库与工具链](docs/model-toolchain-workbench.md)、[容器镜像下载](docs/podman-images.md)。

### 文本与数据

使用分词可视化与分词器对比、Unicode 检查、文本差异与指标、正则实验、Embedding 分析和数据集实验室；统计代码量，或转换文件与 Base64。

Tokenizer 与 Embedding 模型的下载、转换和注册统一在资产中心完成。见 [NLP 工具箱](docs/nlp-toolbox.md)、[Embedding 实验室](docs/embedding-lab.md)、[代码量统计](docs/code-stats.md)。

### 图像与文档

查看 PDF，制作扫描效果，进行颜色、阈值、轮廓、边缘、形态学和几何变换实验。字体排版实验室支持系统字体与本地字体导入、CJK / 西文字体组合及 SVG、PNG 和度量数据导出；图像生成使用已配置的服务。

见 [视觉工具箱](docs/visual-toolbox-p0.md)、[字体排版实验室](docs/font-lab-research-and-design.md)、[图像生成配置](docs/配置/image-gen.md)。

### AI 与接口

接口压测面向 OpenAI 兼容服务，记录流式延迟与吞吐；智能输入按住左 Alt 录音，松开后转写并按需整理，写入当前焦点。

接口压测与语音服务需要各自的服务配置或登录，调用可能消耗额度。智能输入依赖本机 `mmx-cli` 的登录状态。见 [智能输入兼容与验收](docs/smart-input-compatibility.md)。

## 开始使用

### 下载 Windows 安装包

从 [GitHub Releases](https://github.com/Bye-lemon/lml-tookits/releases) 的已发布条目中选择 Windows x64 安装包：NSIS 用于常规安装，MSI 用于 Windows Installer 部署。

**当前源码版本为 `3.0.15`，不代表对应安装包已发布。** 下列下载沿用 **2026-10-10** 的核查记录，本次 README 整理未重新核验远端发布状态：

- [v0.2.9 · NSIS 安装程序](https://github.com/Bye-lemon/lml-tookits/releases/download/v0.2.9/lml-tool_0.2.9_x64-setup.exe)
- [v0.2.9 · MSI 安装程序](https://github.com/Bye-lemon/lml-tookits/releases/download/v0.2.9/lml-tool_0.2.9_x64_zh-CN.msi)

该记录中的仓库为私有仓库，下载需要有访问权限的 GitHub 账号。旧安装包不包含当前源码的全部功能；本文功能说明以当前源码为准。运行当前源码请使用下方开发步骤。

<details>
<summary>发布记录与安装后 CLI</summary>

原核查记录中，最新已发布版本为 [v0.2.9](https://github.com/Bye-lemon/lml-tookits/releases/tag/v0.2.9)，发布于 2026-08-09。[v3.0.8 的 Release 工作流](https://github.com/Bye-lemon/lml-tookits/actions/runs/36739259537) 于 2026-09-30 失败，截至记录日期没有对应的已发布 Windows 安装包。源码标签、工作流运行及草稿 Release 均不等于已发布版本。

- NSIS 安装会生成 `lml-tool.exe`，并将安装目录加入当前用户 `PATH`；卸载时移除该条目。
- MSI 也包含 `lml-tool.exe`，但添加 `PATH` 为可选步骤，默认不勾选。静默安装可用 `ADDCLIINSTALLDIRTOPATH=1` 启用。
- 安装后新开终端，再运行 `lml-tool --help`。

发布与安装验收说明见 [Windows 安装与更新](docs/windows-release.md)。

</details>

### 从源码运行

准备 [Node.js 22.12.0 或更新版本](https://nodejs.org/)、[Rust](https://www.rust-lang.org/tools/install) 及 [Tauri 的 Windows 开发依赖](https://v2.tauri.app/start/prerequisites/)（包括 C++ 构建工具与 WebView2）。

在仓库根目录执行：

```powershell
npm install
npm run tauri:dev
```

首次启动需要编译 Rust。开发模式使用 `src-tauri/tauri.dev.conf.json` 支持 Vite 热更新；生产构建使用 `src-tauri/tauri.conf.json` 的 CSP 配置。

## 命令行与 AI 集成

CLI 提供 EC2、网络、代理、环境变量、配置、工具链和镜像源命令。查看本机配置与状态：

```powershell
lml-tool --help
lml-tool config path
lml-tool network interfaces
lml-tool proxy state
lml-tool --json env state
```

尚未安装 CLI 时，可从源码查看帮助：

```powershell
cargo run --manifest-path src-tauri/Cargo.toml --bin lml-tool -- --help
```

<details>
<summary>配置变更与 EC2 命令示例</summary>

以下命令需要先配置对应租户或 profile。`network apply`、`proxy apply` 会修改本机网络或代理设置，`ec2 start` 会向 AWS 发送开机请求。

```powershell
# EC2
lml-tool ec2 list-tenants
lml-tool ec2 list-instances --tenant tenant-dev
lml-tool ec2 start --tenant tenant-dev --instance i-0123456789

# 网络与代理
lml-tool network profiles
lml-tool network apply --profile office --interface "Ethernet"
lml-tool proxy profiles
lml-tool proxy apply --server-profile corp

# 初始化配置
lml-tool config init
```

`--json` 为全局参数，用于结构化输出。各命令的完整参数以 `lml-tool <命令> --help` 为准。

</details>

### 为 AI 客户端接入工具

在 **设置 → AI 集成** 中安装 CLI Skill，或将本机 MCP HTTP 服务写入客户端配置。Skill 支持 Cursor、Codex、Hermes 和 Claude Code；MCP 额外支持 Claude Desktop。

<details>
<summary>Skill 与 MCP 的写入位置</summary>

| 客户端 | CLI Skill | MCP 配置 |
| --- | --- | --- |
| Cursor | `~/.cursor/skills/lml-cli/SKILL.md` | `~/.cursor/mcp.json` |
| Codex | `~/.codex/skills/lml-cli/SKILL.md` | `~/.codex/config.toml` |
| Hermes | `~/.hermes/skills/lml-cli/SKILL.md` | `~/.hermes/config.yaml` |
| Claude Code | `~/.claude/skills/lml-cli/SKILL.md` | `~/.claude.json` |
| Claude Desktop | — | 平台对应的 `claude_desktop_config.json` |

Skill 提供 CLI 使用指引，不包含 MCP。MCP 集成仅更新 `lml-tool` 条目；其认证 Token 也会写入所选客户端配置。

写入后重启或重载客户端。Hermes 可使用 `/reload-mcp`，Codex 可使用 `/mcp` 检查连接。

</details>

## 架构与配置

<p align="center">
  <img src="./assets/readme/architecture.svg" width="100%" alt="React 桌面界面在本地处理文本与图像，通过 Tauri IPC 调用 Rust 服务；CLI 也调用 Rust 功能。Rust 对接 Windows 系统接口、外部服务及本机配置与凭据。">
</p>

React 负责桌面界面与浏览器端文本、图像处理；Tauri IPC 连接 Rust 后端，CLI 也提供部分后端功能的命令入口。系统管理优先直接调用 Windows API、COM / WMI 和注册表；Git、npm、uv 等保留官方工具链入口。具体边界见 [Windows 系统接口](docs/windows-system-api.md)。

应用配置集中在 `%USERPROFILE%\.lml-tool\config.toml`。缓存、会话索引和历史报告按功能单独存放，位置与迁移方式见 [存储管理](docs/storage-management.md)。

<details>
<summary>配置段与字段说明</summary>

| 功能 | 配置段 |
| --- | --- |
| 通用 / MCP | `[general]` |
| 页面自动化 LLM | `[llm]` |
| EC2 租户 | `[tenants.*]` |
| 网络 / 代理 | `[network.*]` / `[proxy.*]` |
| 网页导航 | `[[nav.groups]]` |
| 环境变量 | `[env.*]` |
| 自定义软件源 | `[development_sources]` |
| 应用下载代理 | `[network_proxy]` |
| NLP 缓存目录 | `[nlp_cache]` |
| 项目会话预设 | `[[project_sessions]]` |

字段总览见 [统一配置说明](docs/配置/config.md)，旧 JSON 迁移规则见 [应用配置统一存储](docs/配置/application-config.md)。

</details>

### 凭据存储

AWS `secret_access_key` / `session_token`、页面自动化 LLM 的 `api_key`、MCP 的 `mcp_auth_token`，以及环境变量管理中的 OpenAI `api_key` 与项目 `secret_vars`，保存时写入 **Windows 凭据管理器**（服务名 `lml-tool`），对应 TOML 字段置空。`access_key_id` 等非密钥字段仍保存在 TOML 中。

MCP 一键集成也会将认证 Token 写入对应客户端配置。含密钥的备份、导出文件及客户端配置不应提交到 Git。见 [敏感信息存储](docs/配置/config.md#敏感信息凭据管理器)。

## 开发与构建

桌面应用源码位于仓库根目录，以 React + Tauri 2 为唯一桌面主线。

| 路径 | 内容 |
| --- | --- |
| `src/` | React 界面、路由与浏览器端工具 |
| `src-tauri/` | Rust 服务、CLI、Windows 接口与打包配置 |
| `tests/` | 前端与交互测试 |
| `docs/` | 功能说明、设计规范与验收记录 |
| `docs/配置/` | 各功能配置格式 |

### 检查与测试

在仓库根目录执行：

```powershell
npm run typecheck
npm run lint:ci
npm run lint:compiler
npm run format:check
npm test
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

### 构建 Windows 安装包

```powershell
npm run tauri:build
```

| 产物 | 本地路径 |
| --- | --- |
| NSIS 安装程序 | `src-tauri/target/release/bundle/nsis/` |
| MSI 安装程序 | `src-tauri/target/release/bundle/msi/` |
| 桌面可执行文件 | `src-tauri/target/release/lml-tool-desktop.exe` |

产品名为「英平的工具箱」，安装包文件名以成功构建的产物为准。本地构建不会自动发布至 GitHub；签名、更新和安装生命周期的验收见 [Windows 安装与更新](docs/windows-release.md)。

## 致谢

- [hf-mem](https://github.com/alvarobartt/hf-mem)：通过 Safetensors、GGUF 与 ONNX 元数据估算推理显存的方法。本项目的显存估算参考其公开口径独立实现，不包含其源代码；hf-mem 以 MIT 许可发布，Copyright (c) 2026-present Alvaro Bartolome。

## 文档索引

| 主题 | 文档 |
| --- | --- |
| 开发与协作 | [桌面开发](docs/desktop-development.md) · [依赖迁移](docs/dependency-migration.md) · [项目规范](docs/项目规范.md) · [CodeGraph](docs/codegraph.md) |
| 界面与系统 | [Fluent 设计规范](docs/design-spec.md) · [Windows 系统接口](docs/windows-system-api.md) |
| 安装与存储 | [安装与更新](docs/windows-release.md) · [存储管理](docs/storage-management.md) |
| 模型与实验 | [模型仓库](docs/model-toolchain-workbench.md) · [显存估算](docs/model-memory.md) · [NLP 工具箱](docs/nlp-toolbox.md) · [Embedding 分析](docs/embedding-lab.md) |
| 智能输入 | [兼容与验收](docs/smart-input-compatibility.md) · [3.0.12](docs/smart-input-3.0.12.md) |
| 配置 | [统一配置](docs/配置/config.md) · [EC2](docs/配置/ec2.md) · [网络](docs/配置/network.md) · [代理](docs/配置/proxy.md) · [导航](docs/配置/nav.md) · [环境变量](docs/配置/env.md) · [通用](docs/配置/general.md) |
