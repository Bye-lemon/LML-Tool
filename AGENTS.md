# AGENTS.md

面向编码代理的本仓库速查。

## 产品范围

- **Windows Only** 桌面端（Tauri 2 + React 19 + Vite 6）
- 配置目录：`%USERPROFILE%\.lml-tool\`
- 设计：Windows / WinUI 语义配色（浅色、深色、系统高对比度）+ Huashu 动效 token，见 [docs/design-spec.md](docs/design-spec.md) §4.1、§9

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

- NLP 页面不重复提供侧栏已有的纯跳转入口，不提供示例按钮、内置演示数据或预填演示文本；格式提示用字段约束说明。带当前数据的回放、定位、传递操作按实际功能保留。
- 分词实验室保留一个侧栏入口，内部为 Tokenizer 管理、分词可视化、分词器对比三个 Tab；下载只归管理 Tab，实验只选择缓存。NLP 文本共享属于传递数据的操作，应保留可见入口和快捷键，资源归属随页面 scope 更新。
- 文本对比桌面布局采用左侧上下输入、右侧操作和结果；结果区域独立滚动，核心操作与摘要优先首屏显示。单样本 BLEU/ROUGE 固定 A 为候选、B 为参考，并明确历史结果与当前输入的区别。

- NLP 数据集使用独立三步实验室；文本对比选择同一文件两列并按源行配对。正则只做单样本，状态图必须明确有限状态表示范围。
- 新页面用 `PageShell` + `ToolPageHead`；列表入场用 `StaggerList`
- 可点击卡片加 `interactive-card`；按钮已有 `press-feedback`
- 仅 Windows：自定义标题栏、Credential Manager、PATH 治理
- 不要恢复 Dracula 色或泛用 AI slop 渐变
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
- [docs/design-spec.md](docs/design-spec.md) — UI/动效/平台
