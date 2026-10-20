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

面向编码代理的本仓库速查。

## 产品范围

- **Windows Only** 桌面端（Tauri 2 + React 19.3 + Vite 8 + TypeScript 6），唯一桌面主线。系统管理优先 Rust 直接调用 Windows API / COM / 注册表，不使用系统命令文本解析；Git、npm、uv 等工具链按用途保留。
- 配置目录：`%USERPROFILE%\.lml-tool\`
- 设计：原生 Mica + 全套 Windows 11 Fluent 视觉与交互，深浅主题、系统强调色与高对比度使用 Windows 语义，见 [docs/design-spec.md](docs/design-spec.md) §4.1、§9

## 常用命令

```powershell
npm install
npm run tauri:dev
npm run build
npm run typecheck
npm run lint:ci
npm run lint:compiler
npm run format:check
npm test
cd src-tauri; cargo test --lib
```

## CodeGraph 辅助定位

- 工作区已接入 CodeGraph。符号、调用者、被调用者及影响范围可通过 `npm.cmd run codegraph -- <command>` 查询；精确字符串、配置项及最终代码确认仍使用 `rg` 和源码。
- 首次使用执行 `npm run codegraph:init`；未连接 MCP 或切换分支后执行 `npm run codegraph:sync`，用 `npm run codegraph:status` 检查索引。
- 常用定位：`npm.cmd run codegraph -- query HomePage`、`npm.cmd run codegraph -- node HomePage`、`npm.cmd run codegraph -- callers apply_environment_scene`。
- 索引保存在本地 `.codegraph-workspace/`，不提交。图谱未覆盖或无法解析的动态调用不能当作“没有依赖”；Tauri IPC 需核对 `src/lib/tauri-commands.ts`、Rust 命令及注册入口。
- 配置与使用说明见 [docs/codegraph.md](docs/codegraph.md)。

## 架构要点

| 层         | 路径                                                      |
| ---------- | --------------------------------------------------------- |
| 应用壳     | `src/AppLayout.tsx`、`src/components/layout/TitleBar.tsx` |
| 路由       | `src/main.tsx`（HashRouter）                              |
| Tauri 封装 | `src/lib/tauri-commands.ts`                               |
| Rust 命令  | `src-tauri/src/commands/`                                 |
| 设计 token | `src/index.css`、`src/lib/motion-tokens.ts`               |

## 约定

- 技术选型与职责边界见 [工程统一规范](docs/engineering-standards.md)：图标 Lucide；组件编排动效 Motion；统计图表 TanStack Charts；表格使用项目 DataGrid（Dice UI 适配层 + TanStack Table）；步骤与排序复用项目 Dice UI 入口；局部状态 React、跨组件客户端状态 TanStack Store、后端缓存 TanStack Query、表单 TanStack Form + Zod。新代码复用项目入口，不新增同职责的第二套通用实现；存量差异和例外见该文档。

- React Compiler 1.0 覆盖所有 `src` 中的 TS/TSX；构建与推荐 lint 共用 `scripts/react-compiler-scope.mjs`。派生值直接计算，输入变化的状态重置使用有条件的当前组件状态调整；Effect 负责外部同步与取消。生产表单使用 TanStack Form，通过字段或 Store selector 订阅；未保存状态比较 `isDefaultValue`，保存边界保留 Zod 转换和序列化。TanStack Virtual 的可变实例通过 `useVirtualizerSnapshot` 读取快照。不要扩大 `use no memo` 或批量删除已有手工 memoization，见 [依赖迁移约定](docs/dependency-migration.md)。

- NLP 页面不重复提供侧栏已有的纯跳转入口，不提供示例按钮、内置演示数据或预填演示文本；格式提示用字段约束说明。带当前数据的回放、定位、传递操作按实际功能保留。
- 分词实验室保留一个侧栏入口，内部为分词可视化、分词器对比两个 Tab；Tokenizer 与 Embedding 模型管理统一放在资产中心的模型仓库，实验只选择缓存。NLP 文本共享属于传递数据的操作，应保留可见入口和快捷键，资源归属随页面 scope 更新。
- 文本对比桌面布局采用左侧上下输入、右侧操作和结果；结果区域独立滚动，核心操作与摘要优先首屏显示。单样本 BLEU/ROUGE 固定 A 为候选、B 为参考，并明确历史结果与当前输入的区别。

- NLP 数据集使用独立三步实验室；文本对比选择同一文件两列并按源行配对。正则只做单样本，状态图必须明确有限状态表示范围。
- 新页面用 `PageShell` + `ToolPageHead`；列表入场用 `StaggerList`
- 可点击卡片加 `interactive-card`；按钮已有 `press-feedback`
- 仅 Windows：自定义标题栏、Credential Manager、PATH 治理
- 深浅内容区使用 Fluent 中性色；窗口与内容留白共享原生 Mica，主面板卡片与普通控件用半透明填充，代码编辑器与对话框保持清晰实色；使用状态过渡，避免卡片上浮、按钮整体缩放与弹性回弹
- 未明确要求不要 `git commit`

## 界面文案与文件导入

- 说明文字只保留四类信息：输入格式、适用条件、操作后果、陌生概念。复述标题或按钮、功能清单、实现细节、无决策价值的宣传语直接删除，不转移进问号。
- 可选补充说明放在对应标题或控件旁的 `HelpTooltip`；页面级说明使用 `ToolPageHead.help`。问号使用有含义的标签，支持 Hover 和键盘聚焦；不要嵌入按钮、链接或表单 label 内。
- 错误、任务状态、数据截断或范围变化、覆盖/删除/外传等关键后果直接显示。长篇规范与多步骤说明使用 `details`，不要塞满 Tooltip。`lead` / `note` 不作默认装饰。
- 文件导入统一使用 `FileDropzone`（项目 shadcn `Button` + `Input` 组合），隐藏原生文件输入；点击、键盘和拖拽复用相同校验与导入回调。统一格式限制、单/多文件规则、忙碌禁用和同文件重选；原生 Tauri 文件选择的路径授权流程必须保留。主窗口 `dragDropEnabled: false` 使 Windows HTML5 文件拖拽可用；禁止恢复绕过组件校验的全窗口路径拖拽监听。
- 路径型原生附件入口不能把浏览器文件名当作磁盘路径；没有可用拖拽路径时不可宣称支持拖拽。新增同类控件或文案时横向检查其他使用位置。

## 文档

- [README.md](README.md) — 安装与 CLI
- [docs/desktop-development.md](docs/desktop-development.md) — 扩展新功能
- [docs/dependency-migration.md](docs/dependency-migration.md) — 工具链升级与 React Compiler 增量接入
- [docs/design-spec.md](docs/design-spec.md) — UI/动效/平台
- [docs/engineering-standards.md](docs/engineering-standards.md) — 技术选型、状态所有权、统一入口与存量差异
