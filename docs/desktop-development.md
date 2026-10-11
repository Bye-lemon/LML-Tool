# 桌面端开发说明（Tauri）



本文档说明**仓库根目录**下 Tauri 2 桌面端的结构、命令与扩展方式。



## 目录结构



```

.

├── src/                         # 前端（Vite + React + TypeScript + Tailwind + shadcn/ui）

│   ├── main.tsx                 # React 入口（HashRouter + lazy 路由）

│   ├── AppLayout.tsx            # 应用壳：TitleBar、侧栏、主内容、全局 Dialog

│   ├── index.css                # Tailwind + Geist 主题变量

│   ├── lib/

│   │   ├── tools.ts             # 主题、TOOLS、localStorage 持久化

│   │   └── tauri-commands.ts    # 类型化 invoke 封装（新增命令优先在此扩展）

│   ├── components/ui/           # shadcn/ui 组件

│   ├── components/layout/       # AppSidebar、TitleBar、ConfirmProvider、ToolPageHead

│   ├── pages/                   # 各工具页（lazy 加载）

│   │   └── settings/config-forms/  # 配置 Editor 模式 React 表单 + serialize

│   └── app/                     # tray、page-agent、webstack（TypeScript）

├── index.html

├── eslint.config.js             # ESLint flat config（typescript-eslint + react-hooks）

├── src-tauri/                   # Tauri 后端（Rust）

│   ├── src/

│   │   ├── lib.rs               # Tauri 命令注册、窗口与 MCP 启动

│   │   ├── commands/            # 按域拆分的 #[tauri::command]

│   │   │   └── settings/        # 通用设置 + integration/（MCP/Skill 集成）

│   │   ├── env/                 # 环境变量 profile（内置 + 自定义项目）

│   │   ├── mcp.rs               # 本机 MCP HTTP JSON-RPC 服务

│   │   ├── paths.rs             # ~/.lml-tool 路径

│   │   ├── unified_config.rs    # config.toml 读写与片段合并

│   │   └── ...

│   └── Cargo.toml

├── package.json

└── vite.config.js

```



- **配置目录**：`~/.lml-tool/config.toml`（各功能对应 `[段]`），见 [docs/配置/config.md](配置/config.md)。

- **环境变量**：所有项目均在配置中声明 `vars`（默认模板含 npm/pip/uv/rustup/openai，可增删），见 [docs/配置/env.md](配置/env.md)。



## 前端调用后端



优先使用 `src/lib/tauri-commands.ts` 中的类型化封装：



```typescript

import { readConfigFile, writeConfigFile } from "@/lib/tauri-commands";



const content = await readConfigFile("proxy.toml");

```



尚未封装的命令仍可直接 `invoke("command_name", { ... })`。



### MCP 鉴权



客户端应使用 **`Authorization: Bearer <token>`** 或 **`X-MCP-Auth: <token>`**。URL 查询参数 `?token=` **已弃用**（仍兼容，服务端会打印警告）。



## 如何扩展新功能



1. **配置**（若需要）：在 `docs/配置/` 增加规范；Rust 侧在 `unified_config` 注册虚拟文件名。

2. **Rust**：在 `src-tauri/src/commands/` 实现 `#[tauri::command]`，于 `lib.rs` 的 `generate_handler!` 注册。

3. **前端**：`src/lib/tools-constants.ts` 增加 TOOLS 条目；`src/pages/` 新建页面；`src/main.tsx` lazy 注册路由。

4. **配置 Editor**：在 `src/pages/settings/config-forms/` 增加 React 表单并注册 `registry.ts`。



## 开发与构建



```bash

npm install

npm run tauri:dev      # 开发（合并 dev CSP）

npm test               # Vitest

npm run lint:ci        # ESLint 零 warning

npm run format:check

npm run build          # 前端产物

npm run tauri build    # 桌面安装包

```

提交前 Husky 会运行 `scripts/pre-commit.mjs`。`npm install` / `npm ci` 自动安装钩子；已有依赖时可运行 `npm run prepare` 安装。

前端检查读取已暂存的文件内容，执行 Prettier 与 ESLint（零警告），覆盖 `src` 与 `tests`，包括测试 `.mjs`。钩子只检查，不自动改写或暂存文件；失败后运行 `npm run format`、修复 lint，再重新暂存。普通前端文件支持部分暂存；工具配置改动需要先暂存或恢复，配置提交还会执行全量前端检查。

Rust 改动会执行与 CI 相同的 `cargo fmt --check` 与 `cargo clippy --lib --tests -- -D warnings`。Cargo 检查工作区，因此 Rust 文件必须先完整暂存或恢复，避免检查内容与提交内容不一致；首次编译耗时较长。钩子可通过 `npm run precommit:check` 手动执行。网络依赖的安全审计保留在 CI 中。



Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib`



更多说明见根目录 [README.md](../README.md)。

