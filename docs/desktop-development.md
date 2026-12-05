# 桌面端开发说明（Tauri）



本文档说明**仓库根目录**下 Tauri 2 桌面端的结构、命令与扩展方式。



## 目录结构



```

.

├── src/                         # 前端（Vite + React + TypeScript + Tailwind；行为层 @ui-sdk/react）

│   ├── main.tsx                 # React 入口（HashRouter + lazy 路由）

│   ├── AppLayout.tsx            # 应用壳：TitleBar、侧栏、主内容、全局 Dialog

│   ├── index.css                # Tailwind + Geist 主题变量

│   ├── lib/

│   │   ├── tools.ts             # 主题、TOOLS、localStorage 持久化

│   │   └── tauri-commands.ts    # 类型化 invoke 封装（新增命令优先在此扩展）

│   ├── components/ui/           # UI SDK 行为适配层（Fluent 视觉）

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

- **通用控件**：`src/components/ui` 组合 `@ui-sdk/react` parts 与现有 Fluent 类；业务页面只导入项目控件，不直接引用 SDK parts。视觉由 `windows-theme.css` 与 Tailwind 提供，不引入 `@ui-sdk/core/web.css`；使用前先读 `node_modules/@ui-sdk/react/docs/llms.txt`。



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

5. **通用控件**：在 `src/components/ui/` 适配层内组合 `@ui-sdk/react` parts 与现有 Fluent 类；先读 `node_modules/@ui-sdk/react/docs/llms.txt` 和对应组件页。需要行为/ARIA 时优先复用适配层，不新增 Radix/shadcn 依赖。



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

### DSH Windows 沙箱兼容

仓库的 `npm run build`、`npm run dev` 通过 `scripts/vite-sandbox-shim.cjs` 预加载，并用 `--configLoader native` 加载 `vite.config.js`。shim 只在检测到 `DSH_SESSION_ID` / `DSH_SHELL` 时，把 Vite 内部的 `net use` 网络盘探测替换为“无网络映射”；普通终端不改变 Vite 行为。它不修改产物或业务代码，只避免 DSH 沙箱禁止带管道子进程时 `spawn EPERM`。

Vitest 同样通过 `node --require` 预加载该 shim，并使用 `--configLoader native`；`vite.config.js` 固定 `test.pool = "vmThreads"`，避免默认 forks 在沙箱中无法创建子进程。直接运行 `npx vite build` 或 `npx vitest` 不会经过 shim；在 DSH 中统一使用 `npm run build` / `npm run dev` / `npm run test`。Tauri 的 `beforeDevCommand` / `beforeBuildCommand` 复用前两个脚本，因此 `npm run tauri:dev` 与 `npm run tauri:build` 也继承兼容层。

`npm test` 的 Vitest 全量运行在 DSH 中正常；末尾的 `test:hooks` 需要实际调用 git、eslint、cargo，沙箱会明确跳过并提示，在普通终端仍执行完整集成测试。

纯前端验收的真实设置页与 `Ctrl+K` 命令面板仍可在 web fallback 下检查；临时组件画廊入口已随 `acceptance/` 清理删除，2026-12-05 的截图与记录见 [纯前端验收记录](acceptance/2026-12-05-ui-sdk-pure-frontend.md)。

### UI SDK Agent 可操作性

`src/agent.ts` 在页面渲染前创建 `createAgent` 桥，并在浏览器支持时通过 `registerTools` 注册 WebMCP 的 `snapshot` / `query` / `act`。控制台或外部 Agent 可通过 `window.uiAgent` 读取组件；读操作不需要确认，修改值会弹 `window.confirm`，`press` 默认拒绝，只有带 `data-agent-confirm` 的控件才允许人工确认后按下。

DataGrid/TanStack 表格本身不进入快照；表格内的操作按钮仍是 UI SDK 组件，危险行操作应带 `data-agent-confirm`（例如 PortsPage 的结束进程）。需要行选择/打开整行的场景，应为该表建立稳定行 ID 和领域 action，而不是暴露整张表 DOM。

可复用的表格级入口是 `TableAgent`：给它 `label`、当前 `value`、`items` 和 `onValueChange`，它会把稳定行 ID 作为 UI SDK primitive 的 value/items 暴露给 Agent，`setValue` 直接走页面已有的选择回调。当前 `VersionPicker` 已接入；其他表格按需采用，不需要改 TanStack Table 本身。

原生窗口帧由 `window_backdrop.rs` 在设置 Mica 时一并设置：Windows 11 使用 DWM 圆角、语义边框和非客户区渲染；旧系统拒绝这些属性时保持实色回退。崩溃证据写在 `%USERPROFILE%\.lml-tool\crashes`：Rust panic 写 `panic-*.txt`，Windows 未处理异常写 `fatal-*.dmp` 和文本报告，不自动上传。

桥只认识 UI SDK 组件；Dice UI 集合、CodeMirror、Konva、TitleBar 等非 SDK 控件不会出现在快照中。`SecretInput` 带 `data-agent-secret`，快照值为 `[redacted]`；密码/卡号/验证码由 SDK 自动脱敏。WebMCP 注册依赖浏览器的 `document.modelContext`，Tauri WebView2 是否支持需实机确认；不支持时 `window.uiAgent` 仍可给应用内模型使用。

提交前 Husky 会运行 `scripts/pre-commit.mjs`。`npm install` / `npm ci` 自动安装钩子；已有依赖时可运行 `npm run prepare` 安装。

前端检查读取已暂存的文件内容，执行 Prettier 与 ESLint（零警告），覆盖 `src` 与 `tests`，包括测试 `.mjs`。钩子只检查，不自动改写或暂存文件；失败后运行 `npm run format`、修复 lint，再重新暂存。普通前端文件支持部分暂存；工具配置改动需要先暂存或恢复，配置提交还会执行全量前端检查。

Rust 改动会执行与 CI 相同的 `cargo fmt --check` 与 `cargo clippy --lib --tests -- -D warnings`。Cargo 检查工作区，因此 Rust 文件必须先完整暂存或恢复，避免检查内容与提交内容不一致；首次编译耗时较长。钩子可通过 `npm run precommit:check` 手动执行。网络依赖的安全审计保留在 CI 中。



Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib`



更多说明见根目录 [README.md](../README.md)。
