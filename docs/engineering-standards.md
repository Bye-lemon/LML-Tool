# 工程统一规范

新增和修改代码的默认选择。本文负责技术选型与职责边界；[设计规范](design-spec.md)负责视觉与交互；[决策记录](decisions.md)记录非常规取舍。差异清单和逐轮实施记录不再保留：代码与测试是现状的权威来源。

## 1. 原则

- 同一职责使用一个默认入口；不同职责允许不同工具。先确定数据、状态和生命周期的所有者，再选库。
- 不新增第二套通用 UI、图标、状态、表单、图表或动效库。确有缺口时先写清需求、替代方案、影响范围和验收条件，再改本规范。
- 安装依赖、成功构建、存在封装，都不等于行为覆盖或视觉验收。
- 版本以锁文件为准，本文不重复维护版本号。

## 2. 默认技术与入口

| 职责 | 统一选择 | 项目入口与边界 |
| --- | --- | --- |
| 桌面宿主 | Tauri 2 + Rust，Windows Only | 原生能力优先 Windows API / COM / 注册表；git、npm、uv 等工具链按用途保留 |
| 页面与路由 | React + React Router `HashRouter` | `src/main.tsx`、`src/lib/routes.ts`；沿用懒加载 |
| 通用 UI | UI SDK 行为层 + 项目 Fluent 适配层 | `@ui-sdk/react/<component>` 仅在 `src/components/ui/`；业务页面只导入项目控件 |
| 页面结构 | `PageShell` + `ToolPageHead` | 内部复用 `WorkbenchSplit`、`SectionTabs` 等布局 |
| 样式与主题 | Tailwind + Fluent 语义 token | `src/index.css`、`cn()`；深浅色、系统强调色和高对比度 |
| 功能图标 | Segoe Fluent Icons | `src/components/ui/fluent-icons.tsx`；工具映射 `src/lib/tool-icons.ts`；不引入 Lucide |
| 组件编排动效 | Motion | `motion/react`、`src/components/layout/motion.tsx`、`PageTransition` |
| 动效参数与偏好 | 共享 token + Windows 适配 | `src/lib/motion-tokens.ts`、`useWindowsReducedMotion` |
| 组件内部状态 | React `useState` / `useReducer` | 单个组件树的临时交互状态 |
| 跨组件客户端会话状态 | TanStack Store | `createStore`、`useSelector`、`setState`；按 scope / 任务 key 隔离 |
| 后端或远程数据缓存 | TanStack Query | `src/lib/query-client.ts`、领域 Query hooks；含 IPC 可刷新快照 |
| 表单与校验 | TanStack Form + Zod | `src/components/ui/form-model.ts`、`form.tsx`；保留领域序列化器 |
| 可搜索选择 | UI SDK Combobox | `src/components/ui/combobox.tsx` |
| 批量操作栏 | UI SDK Toolbar | `src/components/ui/action-bar.tsx`；选择状态由页面持有 |
| 两栏工作台 | UI SDK Resizable | `src/components/ui/workbench-split.tsx`；窄窗回退与比例持久化在适配层 |
| 通用统计图表 | TanStack Charts | 笛卡尔图复用 `src/components/charts/CartesianChart.tsx`、`chart-model.ts` |
| 数据表格 | 项目 DataGrid + TanStack Table | `src/components/ui/data-grid.tsx`；状态订阅与特性包都在此文件；行选择用 `TableAgent` 暴露稳定 ID |
| 步骤条 | 项目自有 Fluent 步骤条 | `src/components/ui/stepper.tsx`；tablist 语义、完成态与禁用步骤由适配层维护 |
| 拖拽排序 | dnd-kit + 项目适配层 | `src/components/ui/sortable.tsx`；鼠标、触摸与键盘三套传感器，SDK 没有排序原语 |
| 长列表虚拟化 | TanStack Virtual | 通过 `useVirtualizerSnapshot` 读取可变实例 |
| 防抖、节流和批处理 | TanStack Pacer | `src/lib/pacing.ts` |
| 应用级快捷键 | TanStack Hotkeys + 项目注册层 | `src/lib/shortcuts.ts`、`useAppShortcut` |
| Markdown / 代码高亮 | marked + DOMPurify + pele / TanStack Highlight | `src/lib/github-markdown.ts`、`src/components/home/GitHubMarkdownView.tsx`；`src/lib/code-highlight.ts`、`src/components/ui/code-highlight.tsx` |
| 提示与错误 | Toast + `OverlayHost` + 共享反馈 | `src/components/ui/toast.tsx`、`src/lib/toast.ts`、`src/lib/feedback.ts`；查询失败用 `QueryErrorState` |
| 确认对话框 | `ConfirmProvider` / `useModals` | 不新增 `window.confirm`、`alert` 或独立全局确认状态 |
| 文件导入 | `FileDropzone` | 点击、键盘和拖拽共享校验；保留 Tauri 路径授权 |
| IPC 与错误契约 | 类型化领域 API | `src/lib/tauri-commands.ts` 或领域 `*-api.ts`；领域层调 `invokeCommand`，DTO 由脚本生成 |
| 质量检查 | Vitest + Testing Library、Rust tests、ESLint、Prettier | `npm run test:affected` 按影响范围运行；全量分片留在 CI 与发版；原生、真实网络和视觉分别验收 |

## 3. 状态所有权

「状态统一为 TanStack Store」只适用于跨组件客户端会话状态，不能替换所有 React 状态或 Query 缓存。

| 判断条件 | 所有者 | 示例 |
| --- | --- | --- |
| 只供当前组件交互 | React | 弹窗开关、悬停、拖动预览 |
| 需要校验、提交、重置的字段集合 | TanStack Form | 设置编辑器、配置数组、带保存基线的表单 |
| 外部可重新读取的数据 | TanStack Query | 配置、云实例列表、资产目录快照 |
| 跨组件共享的客户端意图或会话 | TanStack Store | 数据集 scope、实验会话、跨页任务展示 |
| 来自浏览器、原生或第三方运行时 | 适配器 + `useSyncExternalStore` | 媒体查询、Windows 偏好、外部面板可见性 |
| 持久化业务记录或机密 | Rust 配置 / 文件 / Credential Manager | 配置、实验记录、凭证 |

- 每份可变业务数据只有一个可写所有者。不维护 Query、Store 和组件三份副本再用 Effect 互相同步。
- 派生值直接计算；Effect 负责外部同步、订阅和取消。异步任务保留请求身份、过期响应检查、取消和串行保存。
- Store 声明组件、scope、会话或应用生命周期；页面卸载不能无意取消模块拥有的后台任务。
- 后台活动只有一份只读投影：`src-tauri/src/activity.rs` 把计算任务、生图队列、开发环境操作、下载、插件安装、长驻服务与首次环境准备汇总成活动快照，各子系统继续持有自己的任务状态与取消原语。新增长耗时操作在入口用 `begin_transfer` 登记，登记失败不能影响操作本身。
- 不用 Form 包装每个即时开关、搜索框和播放器控件；需要字段集合校验、提交或保存基线时进入 Form 边界。
- `localStorage` 只保存非敏感界面偏好或明确可恢复草稿；处理损坏值，不作为响应式状态或第二套后端配置。

## 4. 图标、图表、动效和控件

- **图标**：Segoe Fluent Icons 具名导入，尺寸用 `size-*`，颜色用 `currentColor` 与语义 token。Windows 10 回退 Segoe MDL2 Assets；纯图标按钮必须有可访问名称。
- **图表**：通用折线、柱形、散点、面积和环图用 TanStack Charts，优先扩展共享模型。零值、缺失值和非有限值不可混同；图表、表格和导出必须声明数据范围、单位及版本。分页和虚拟化不能隐式截断统计范围。
- 图表职责例外：正则结构图 / 向量投影 / Trace 时间轴 / 证据关系允许 SVG 或 Canvas；图像掩膜编辑用 Konva；单值额度环和音频波形允许局部 SVG；独立导出报告保持自包含。
- **动效**：进入、退出、列表和布局编排用 Motion；简单 hover / focus / pressed 颜色过渡和持续加载允许 CSS。默认参数为 `DURATION.micro`、`DURATION.ui`、`EASE.expoOut`、`ENTER_Y`、`STAGGER_MS`，启动前调用 `applyMotionTokens()` 发布为 CSS 变量。React 用 `useWindowsReducedMotion`，CSS 同时处理媒体查询与 `data-windows-reduced-motion`；减少动态效果时保留文字状态和操作反馈。
- **控件**：普通按钮、复选框、输入和选择器使用 `src/components/ui`。原生元素允许存在于共享控件内部、隐藏文件输入、range / color 等专用控件、标题栏和图节点中。自定义可见控件须明确热区、焦点、禁用、键盘和高对比度行为。
- **UI SDK**：行为、ARIA、焦点与键盘由 `@ui-sdk/react` parts 提供；颜色、尺寸、材质和动效由 Tailwind 与 Windows token 提供。业务页面只从 `src/components/ui/` 导入。使用前读 `node_modules/@ui-sdk/react/docs/llms.txt`，自建 primitive 再读 `core.md` 与 `rendering.md`。不引入 `@ui-sdk/core/web.css`；浮层使用浏览器 top layer，需检查父级选择器和事件冒泡。
- 项目不再依赖 `@base-ui/*`、`@radix-ui/*` 或 vendored 的第三方组件源码；SDK 没有原语的能力（步骤条、拖拽排序）按同一套 token 自己实现，ESLint 保留对 `@base-ui/*` 的禁令作为回退防线。
- `NativeSelect` 兼容原生 value / change；单选保留原生表单值并复用项目 `Select` 弹层，多选 / listbox 保留原生 `<select>`。复杂列表直接用 `Select`。

## 5. 数据访问、调度与反馈

- 页面调用类型化领域函数，领域函数调用 `invokeCommand` 并统一 `CommandError`。Channel、事件监听和二进制返回在领域边界封装；不在 JSX 中拼命令名或解析后端错误。
- DTO 生成只验证类型契约是否更新；`invokeCommand` 仍接受字符串命令名，不能宣称全部 IPC 名称和参数已有编译期校验。
- Query 负责缓存、刷新、重试和失效；Store 负责客户端任务阶段与意图。模型会话、租约和下载控制器不是普通可重读数据，不改为 Query 自动重试。
- 写入成功后失效相关 Query；不把旧缓存显示成新的确认结果。破坏性操作不自动重试。
- Pacer 控制调用密度，不替代 AbortController、任务队列、轮询、超时和 rAF。流式事件可合并通知，但不丢数据、不改变保存顺序。
- 操作提示走 `feedback.ts` / `toast.ts`；字段错误靠近字段，查询错误保留重试入口。旧结果、数据范围变化、覆盖、删除和外传后果直接显示，不只放 Tooltip 或短暂 toast。

## 6. 变更验收

新增或修改功能先确认默认入口，并执行仓库 Intent 检查。评审须回答：状态由谁持有，数据范围是什么，任务由谁取消，错误在哪里显示，是否保留键盘和 Windows 偏好。

- 文档修改：跑 `npm run check:agent`，检查链接与格式，不重跑全量应用测试。
- `src/` 或单个测试文件：`npm run test:affected` 用 Vitest 的 import 图选相关用例；零命中时脚本自动回退全量，不会静默通过。
- 共享面改动（`src/components/ui/`、`src/types/`、`src/lib/generated/`、`src/lib/` 枢纽模块、`tests/setup.ts` 与测试夹具、测试配置）：同一脚本回退全量。子集只换本地反馈时间，不改变「PR 与发版跑全量分片」这条信任来源。
- `src-tauri/`：跑 `cargo test --lib`（含 `ipc_bindings::tests::bindings_are_current` 拦截 `tauri-specta` 漂移），Rust 改动不触发前端全量。
- 类型检查与 lint 单独跑：选择器不覆盖类型错误和 lint 规则。
- 构建只证明打包；视觉、原生窗口、真实网络、模型推理和云操作分别报告证据。
