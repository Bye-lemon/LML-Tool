# AGENTS.md

面向编码代理的本仓库速查。

## 产品范围

- **Windows Only** 桌面端（Tauri 2 + React 19 + Vite 6）
- 另有 WinUI 3 原生版：**英平工具箱**（`winui3/`，Fluent + Mica）
- 配置目录：`%USERPROFILE%\.lml-tool\`
- 设计：Geist 配色 + Huashu 动效 token，见 [docs/design-spec.md](docs/design-spec.md) §4.1、§9；WinUI 版走系统 Fluent 色板

## 常用命令

```powershell
npm install
npm run tauri:dev
npm run build
npm run typecheck
npm run lint:ci
npm run format:check
npm test
cd src-tauri; cargo test --lib
cd winui3; dotnet test YingpingToolbox.Core.Tests/YingpingToolbox.Core.Tests.csproj
```

## 架构要点

| 层 | 路径 |
|----|------|
| 应用壳 | `src/AppLayout.tsx`、`src/components/layout/TitleBar.tsx` |
| 路由 | `src/main.tsx`（HashRouter） |
| Tauri 封装 | `src/lib/tauri-commands.ts` |
| Rust 命令 | `src-tauri/src/commands/` |
| 设计 token | `src/index.css`、`src/lib/motion-tokens.ts` |

## 约定

- 新页面用 `PageShell` + `ToolPageHead`；列表入场用 `StaggerList`
- 可点击卡片加 `interactive-card`；按钮已有 `press-feedback`
- 仅 Windows：自定义标题栏、Credential Manager、PATH 治理
- 不要恢复 Dracula 色或泛用 AI slop 渐变
- 未明确要求不要 `git commit`

## 文档

- [README.md](README.md) — 安装与 CLI
- [docs/desktop-development.md](docs/desktop-development.md) — 扩展新功能
- [docs/design-spec.md](docs/design-spec.md) — UI/动效/平台
- [winui3/README.md](winui3/README.md) — 英平工具箱（WinUI 3 / Fluent / Mica）
