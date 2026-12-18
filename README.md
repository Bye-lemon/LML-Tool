<p align="center">
  <img src="./assets/readme/banner.svg" width="100%" alt="英平的工具箱 · lml-tool：集中管理 Windows 开发环境、模型资产与分析工具，提供桌面和 CLI 入口。">
</p>

<h1 align="center">英平的工具箱 · lml-tool</h1>

<p align="center">在一个 Windows 工作台中管理开发环境、模型资产，分析文本与图像，并提供智能输入。</p>

**仅支持 Windows。** 桌面端采用 Tauri 2 + React 19 + Vite 8 + TypeScript 6，界面遵循 Windows 11 Fluent，支持原生 Mica、深浅主题、系统强调色与高对比度。配置目录为 `%USERPROFILE%\.lml-tool\`。

## 主要工作区

- **环境与系统**：工作 / 居家环境模式、环境变量、镜像源、系统代理、IP / DNS、EC2、端口、SSH、开发工具链与网页导航。
- **资产中心**：模型仓库、Tokenizer 与 Embedding 缓存、容器镜像、商店软件、素材搜索；显存估算只读模型元数据，不下载权重。
- **文本与数据**：分词可视化与对比、Unicode、文本差异与 BLEU/ROUGE、正则、Embedding、数据集实验室、代码量统计、文件与 Base64 转换。
- **图像与文档**：PDF 查看、扫描效果、颜色/阈值/轮廓/边缘/形态学/几何变换、字体排版、图像生成。
- **AI 与接口**：OpenAI 兼容接口压测；智能输入按住左 Alt 录音，松开后转写并按需整理。

切换环境模式会修改系统配置；IP / DNS 变更可能中断网络。接口压测、语音和图像生成需要各自的服务配置，可能消耗额度。智能输入法复用「设置 → AI 与集成 → 模型服务」的 DeepSeek 配置。

## 开始使用

### 下载 Windows 安装包

从 [GitHub Releases](https://github.com/Bye-lemon/lml-tookits/releases) 选择 Windows x64 安装包：NSIS 用于常规安装，MSI 用于 Windows Installer 部署。当前源码版本为 `3.0.16`，不代表对应安装包已发布；可下载的公开版本仍为 2026-10-10 核查到的 v0.2.9：

- [v0.2.9 · NSIS 安装程序](https://github.com/Bye-lemon/lml-tookits/releases/download/v0.2.9/lml-tool_0.2.9_x64-setup.exe)
- [v0.2.9 · MSI 安装程序](https://github.com/Bye-lemon/lml-tookits/releases/download/v0.2.9/lml-tool_0.2.9_x64_zh-CN.msi)

仓库为私有仓库，下载需要有访问权限的 GitHub 账号；旧安装包不包含当前源码的全部功能，运行当前源码请用下方步骤。发布与安装验收见 [Windows 安装与更新](docs/windows-release.md)。

### 从源码运行

准备 [Node.js 22.12.0 或更新版本](https://nodejs.org/)、[Rust](https://www.rust-lang.org/tools/install) 及 [Tauri 的 Windows 开发依赖](https://v2.tauri.app/start/prerequisites/)（C++ 构建工具与 WebView2）。

```powershell
npm install
npm run tauri:dev
```

开发模式使用 `src-tauri/tauri.dev.conf.json` 支持 Vite 热更新；生产构建使用 `src-tauri/tauri.conf.json`。

### 检查与构建

```powershell
npm run typecheck
npm run lint:ci
npm run lint:compiler
npm run format:check
npm test
npm run test:affected
npm run check:agent
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run tauri:build
```

| 产物 | 本地路径 |
| --- | --- |
| NSIS 安装程序 | `src-tauri/target/release/bundle/nsis/` |
| MSI 安装程序 | `src-tauri/target/release/bundle/msi/` |
| 桌面可执行文件 | `src-tauri/target/release/lml-tool-desktop.exe` |

只构建 MSI 使用 `npx tauri build --bundles msi`。本地构建不会自动发布。

## 命令行与 AI 集成

CLI 提供 EC2、网络、代理、环境变量、配置、工具链和镜像源命令：

```powershell
lml-tool --help
lml-tool config path
lml-tool network interfaces
lml-tool proxy state
lml-tool --json env state
```

未安装 CLI 时：

```powershell
cargo run --manifest-path src-tauri/Cargo.toml --bin lml-tool -- --help
```

`--json` 是全局参数；完整参数以 `lml-tool <命令> --help` 为准。`network apply`、`proxy apply` 会修改本机网络或代理，`ec2 start` 会向 AWS 发送开机请求。

### 为 AI 客户端接入工具

在 **设置 → AI 集成** 中安装 CLI Skill，或把本机 MCP HTTP 服务写入客户端配置。Skill 支持 Cursor、Codex、Hermes、Claude Code；MCP 额外支持 Claude Desktop。

| 客户端 | CLI Skill | MCP 配置 |
| --- | --- | --- |
| Cursor | `~/.cursor/skills/lml-cli/SKILL.md` | `~/.cursor/mcp.json` |
| Codex | `~/.codex/skills/lml-cli/SKILL.md` | `~/.codex/config.toml` |
| Hermes | `~/.hermes/skills/lml-cli/SKILL.md` | `~/.hermes/config.yaml` |
| Claude Code | `~/.claude/skills/lml-cli/SKILL.md` | `~/.claude.json` |
| Claude Desktop | — | 平台对应的 `claude_desktop_config.json` |

写入后重启或重载客户端（Hermes `/reload-mcp`，Codex `/mcp`）。MCP 集成会更新 `lml-tool` 条目并写入认证 Token。

## 配置与凭据

配置集中在 `%USERPROFILE%\.lml-tool\config.toml`，包含 `[general]`、`[llm]`、`[tenants.*]`、`[network.*]`、`[proxy.*]`、`[[nav.groups]]`、`[env.*]`、`[project_sessions]` 等段。缓存、会话索引和历史报告按功能单独存放。

AWS 密钥、LLM `api_key`、MCP Token、OpenAI `api_key` 与项目 `secret_vars` 保存到 **Windows 凭据管理器**（服务名 `lml-tool`），TOML 对应字段置空。含密钥的备份、导出文件和客户端配置不应提交到 Git。

## 文档

| 文档 | 内容 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 编码代理路由：命令、入口、陷阱、强制规则 |
| [工程统一规范](docs/engineering-standards.md) | 技术选型、状态所有权、统一入口 |
| [设计规范](docs/design-spec.md) | 视觉、动效、平台语义 |
| [决策记录](docs/decisions.md) | 非常规决策与依赖冻结 |
| [Windows 安装与更新](docs/windows-release.md) | 发布、签名、安装验收 |
| [TODO4Human](TODO4Human.md) | 人工待办与复核项 |

## 致谢

- [hf-mem](https://github.com/alvarobartt/hf-mem)：通过 Safetensors、GGUF 与 ONNX 元数据估算推理显存的方法。本项目的显存估算参考其公开口径独立实现，不包含其源代码；hf-mem 以 MIT 许可发布，Copyright (c) 2026-present Alvaro Bartolome。
- [Swarm](https://califa.github.io/swarm-site/) 与 [swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors)：界面重绘彩蛋的光标编排与动效灵感；本项目为基于 Canvas 的独立实现，未复用其代码。
