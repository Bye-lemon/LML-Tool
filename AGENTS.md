<!-- intent-skills:start -->
## Skill Loading

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before editing files for a substantial task:
- Run `npm exec --no -- intent list` from the workspace root to see available local skills.
- If a listed skill matches the task, run `npm exec --no -- intent load <package>#<skill>` before changing files.
- Use the loaded `SKILL.md` guidance while making the change.
- Monorepos: when working across packages, run the skill check from the workspace root and prefer the local skill for the package being changed.
- Multiple matches: prefer the most specific local skill for the package or concern you are changing; load additional skills only when the task spans multiple packages or concerns.
<!-- intent-skills:end -->

# AGENTS.md

面向编码代理的路由。可机械执行的规则由 ESLint、`npm run check:agent` 和测试执行；本文只留入口、命令、代码里看不出的陷阱和设计取舍。

## 命令

```powershell
npm run tauri:dev        # 本机先设「dev 陷阱」里的三个变量
npm run typecheck
npm run lint:ci
npm run lint:compiler
npm run format:check
npm test                 # Vitest + pre-commit hook 测试
npm run test:affected    # 只跑改动影响的测试；命中共享面自动回退全量
npm run bump -- patch    # 只同步版本并提交；手动 PR，合并后按 windows-release.md 打标签
cd src-tauri; cargo test --lib
npx tauri build --bundles msi   # 只构建 MSI；允许一次 danger-full-access
```

- 未明确要求不要 `git commit`。
- 改 Markdown、依赖或本文件后跑 `npm run check:agent`：校验 AGENTS.md 体积、文档链接可达、禁止的文档目录、UI SDK 精确版本。
- 新规则先落成 ESLint/测试，再删说明文字；不要在文档里写 PR 级摘要，也不新增计划类文档。

## 本机 dev 陷阱（Windows + 亚信/飞连）

未签名的 `target\debug\lml-tool-desktop.exe` 写 `%LOCALAPPDATA%\lml-tool-storage` 会被按「程序 + 路径」拦截（os error 5，不是 ACL）。把三个目录移进工作区：

```powershell
$env:LML_TOOL_HOME = "D:\PlayGround\lml-tool\target\dev-home"
$env:LML_TOOL_STORAGE_DIR = "D:\PlayGround\lml-tool\target\dev-storage"
$env:WEBVIEW2_USER_DATA_FOLDER = "D:\PlayGround\lml-tool\target\dev-webview"
npm run tauri:dev
```

- 变量只对当前终端有效，且只在 debug 构建生效（安装版忽略）；实现见 `src-tauri/src/paths.rs`、`src-tauri/src/storage/mod.rs`。
- 端点安全软件偶尔也拦 WebView2 建窗：panic os error 5 或 `WebView2 error 0x8000FFFF`，且没有 `[setup]` 输出。改走安装版验收或给 exe 加白名单，不是代码问题。

## 构建与磁盘

- 迭代用 `cargo check` / `cargo clippy`；`cargo build`、`npm run tauri:build` 只在需要产物时跑一次。
- 同一 `src-tauri/target` 不并行跑两个 cargo/tauri；后台构建期间不改源码，改了必须重跑。
- 清理顺序：先删 `target/debug/incremental`，再 `cargo clean -p <crate>`。禁止全量 `cargo clean` 或删整个 target。
- 不要给单条命令加 `--target-dir`；确需外置时统一设 `CARGO_TARGET_DIR`，并确认 `cargo metadata` 与 `tauri build` 读到同一路径。
- 编辑大文件不要「整读 → 改字符串 → 整体写回」：单次读取 2000 行会静默截断。用定点编辑，写完核对文件末尾与语法。
- `npm ci` 在本机会装不全：`cdn.npmmirror.com` 的连接被重置，私有仓库 `192.168.64.212:9091` 也会断连或校验不过。装依赖时把 registry 与 lockfile 里的 `resolved` 临时指向 `https://mirrors.huaweicloud.com/repository/npm/`，装完把 lockfile 还原。
- 报「已验证」前跑对应命令并贴真实输出；环境错误先区分沙箱/权限（`spawn EPERM`、`Os { code: 5 }`）与代码。

## 代码入口

| 用途 | 入口 |
| --- | --- |
| 路由与懒加载 | `src/lib/routes.ts`、`src/main.tsx`（HashRouter） |
| 侧栏与工具注册 | `src/lib/nav-groups.ts`、`src/lib/tools-constants.ts` |
| 页面骨架 | `PageShell` + `ToolPageHead`；列表 `StaggerList`，卡片 `interactive-card` |
| 通用控件 | 只从 `src/components/ui/` 导入（@ui-sdk/react 适配层） |
| 图标 | `src/components/ui/fluent-icons.tsx`；工具图标映射 `src/lib/tool-icons.ts` |
| 领域 API / IPC | `src/lib/tauri-commands.ts` 或 `src/lib/*-api.ts`；Rust 在 `src-tauri/src/commands/` |
| 表格行 Agent | `src/components/ui/table-agent.tsx` 的 `TableAgent` |
| 原生窗口帧 / 崩溃 | `src-tauri/src/window_backdrop.rs`、`src-tauri/src/crash.rs` |

## 已被 lint 与门禁强制的约定

- 页面与组件只从 `src/components/ui/` 取控件；禁止 import `@ui-sdk/react|core`、`@radix-ui/*`、`@base-ui/*`、`lucide-react`、`recharts`（ESLint）。
- 文件导入只用 `FileDropzone`，不写原生 `<input type="file">`；页面不新增裸 `<select>`（ESLint）。
- 视图不拼 `invoke`/`invokeCommand`，不调 `window.confirm|alert`；确认用 `ConfirmProvider/useModals`，反馈用 `feedback.ts`/`toast`（ESLint）。
- 开发环境与工具链页面只从 `src/components/ui/` 和领域共享件（`WorkbenchListRow`、`RelatedSourcesList`、`WorkbenchStatus`）取控件；新的行样式、状态标记先落共享件。裸 `<button>` 与重复的 `border-t px-3 py-2` 行标记由 ESLint 和 `npm run check:agent` 拦住。
- `@ui-sdk/react` 与 `@ui-sdk/core` 必须精确同版本，不引 `@ui-sdk/core/web.css`；文档目录、链接和体积见 `npm run check:agent`。
- React Compiler 覆盖全部 `src/**/*.tsx`，范围唯一来源 `scripts/react-compiler-scope.mjs`。派生值直接算；输入重置用组件内条件调整；Effect 只做外部同步与取消。

## 设计取舍（lint 不了）

- 只支持 Windows 10/11；系统管理优先 Rust 直调 Win32/COM/注册表，不解析命令行文本（git/npm/uv 等工具链保留）。
- 原生 Mica + Fluent：窗口与内容留白共享 Mica，卡片半透明，编辑器与对话框实色；避免卡片上浮、按钮整体缩放、弹性回弹。
- 文案只保留输入格式、适用条件、操作后果、陌生概念；重复标题/按钮、功能清单、宣传语删除。可选说明放 `HelpTooltip` 或 `ToolPageHead.help`；错误、截断、覆盖/删除/外传等后果就地显示。
- 视觉 token、间距、焦点、材质和平台边界见 [docs/design-spec.md](docs/design-spec.md)。
- 测试分层：本地用 `npm run test:affected` 按 import 图选用例，共享面（`src/components/ui/`、`src/types/`、`src/lib/generated/`、枢纽 `src/lib/*.ts`、`tests/setup.ts` 与测试夹具）由同一脚本回退全量；子集只换反馈时间，CI 与发版仍跑全量分片。
- 技术选型、状态所有权和统一入口见 [docs/engineering-standards.md](docs/engineering-standards.md)。

## 非显然的为什么

- Agent 桥固定在 `src/agent.ts`，必须在 React 渲染前 import；写操作先 `window.confirm`，敏感输入标 `data-agent-secret`，行内危险操作标 `data-agent-confirm`。
- 原生窗口外框只在 `window_backdrop.rs` 设置，页面不另画外框；崩溃证据写 `%USERPROFILE%\.lml-tool\crashes`，不上传。
- 依赖冻结与升级触发条件见 [docs/decisions.md](docs/decisions.md)；发布、签名、更新边界见 [docs/windows-release.md](docs/windows-release.md)。

## 文档

- [README.md](README.md) — 安装、CLI、构建
- [docs/design-spec.md](docs/design-spec.md) — 视觉、交互、平台语义
- [docs/engineering-standards.md](docs/engineering-standards.md) — 选型、状态所有权、入口
- [docs/decisions.md](docs/decisions.md) — 非常规决策与依赖冻结
- [docs/windows-release.md](docs/windows-release.md) — 发布与安装验收
- [TODO4Human.md](TODO4Human.md) — 人工待办
