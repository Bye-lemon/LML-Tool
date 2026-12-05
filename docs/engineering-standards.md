# 工程统一规范与现状清单

检查及收敛日期：2026-10-20。范围：当前工作区的 `src/`、依赖声明、共享入口和相关文档，包含未提交代码。本文规定新增和修改代码的默认选择；第 6 节记录本轮已完成的收敛与保留边界。

## 1. 原则

同一职责使用一个默认入口；不同职责允许使用不同工具。先确定数据、状态和生命周期的所有者，再选择库。不为统一库名改写正确的领域算法或原生接口。

- 本文负责技术选型和职责边界；[设计规范](design-spec.md)负责视觉与交互；[依赖迁移约定](dependency-migration.md)负责迁移过程和历史验证。
- 默认选择约束新增代码，差异清单记录尚待迁移的代码，例外必须对应具体职责。
- 不新增第二套通用 UI、图标、状态、表单、图表或动效库。确有缺口时先记录需求、替代方案、影响范围和验收条件，再调整规范。
- 安装依赖、成功构建和存在封装，不等于完成行为覆盖或视觉验收。

## 2. 默认技术与入口

| 职责                 | 统一选择                                               | 项目入口与边界                                                                                    |
| -------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| 桌面宿主             | Tauri 2 + Rust，Windows Only                           | 原生能力优先 Windows API / COM / 注册表；Git、npm、uv 等工具链按用途保留                          |
| 页面与路由           | React + React Router `HashRouter`                      | `src/main.tsx`、`src/lib/routes.ts`；沿用懒加载，不另加路由系统                                   |
| 通用 UI              | UI SDK 行为层 + 项目 Fluent 适配层                      | `@ui-sdk/react/<component>` + `src/components/ui/`；业务页面只导入项目控件                        |
| 页面结构             | `PageShell` + `ToolPageHead`                           | 内部复用 `WorkbenchSplit`、`SectionTabs` 等布局                                                   |
| 样式与主题           | Tailwind + Fluent 语义 token                           | `src/index.css`、`cn()`；支持深浅色、系统强调色和高对比度                                         |
| 功能图标             | Segoe Fluent Icons                                     | `src/components/ui/fluent-icons.tsx` 具名导入；工具身份集中于 `src/lib/tool-icons.ts`；不引入 Lucide |
| 组件编排动效         | Motion                                                 | `motion/react`、`src/components/layout/motion.tsx`、`PageTransition`                              |
| 动效参数与偏好       | 共享 token + Windows 适配                              | `src/lib/motion-tokens.ts`、`useWindowsReducedMotion`；CSS 同样覆盖原生偏好                       |
| 组件内部状态         | React `useState` / `useReducer`                        | 单个组件树的临时交互状态                                                                          |
| 跨组件客户端会话状态 | TanStack Store                                         | `createStore`、`useSelector`、`setState`；按 scope / 任务 key 隔离                                |
| 后端或远程数据缓存   | TanStack Query                                         | `src/lib/query-client.ts`、`src/hooks/useQueries.ts` 及领域 Query hooks；包括 IPC 可刷新快照      |
| 表单与校验           | TanStack Form + Zod                                    | `src/components/ui/form-model.ts`、`form.tsx`；保留领域序列化器                                   |
| 可搜索选择           | UI SDK Combobox                                        | `src/components/ui/combobox.tsx`；搜索、分组、空态和受控值走 SDK parts                           |
| 批量操作栏           | UI SDK Toolbar                                         | `src/components/ui/action-bar.tsx`；选择状态仍由页面持有，Escape/焦点走 Toolbar                    |
| 两栏工作台           | UI SDK Resizable                                       | `src/components/ui/workbench-split.tsx`；逻辑像素下限、窄窗上下回退和本地比例持久化在适配层        |
| 通用统计图表         | TanStack Charts                                        | 笛卡尔图复用 `src/components/charts/CartesianChart.tsx`、`chart-model.ts`；极坐标等在领域组件组合 |
| 数据表格             | Dice UI 适配层 + TanStack Table v9                     | `src/components/ui/data-grid.tsx`；表格模型保留在 TanStack，行选择用 `TableAgent` 暴露稳定 ID，行内危险操作带 `data-agent-confirm` |
| 步骤与排序           | Dice UI 源码适配                                       | `src/components/ui/stepper.tsx`、`src/components/ui/sortable.tsx`；业务状态仍由页面持有           |
| 长列表虚拟化         | TanStack Virtual                                       | 通过 `useVirtualizerSnapshot` 读取可变实例；虚拟窗口不改变统计范围                                |
| 防抖、节流和批处理   | TanStack Pacer                                         | 输入防抖复用 `src/lib/pacing.ts`；详见[接入范围](pacer-adoption.md)                               |
| 应用级快捷键         | TanStack Hotkeys + 项目注册层                          | `src/lib/shortcuts.ts`、`useAppShortcut`；方向键和控件 Escape 仍由控件负责                        |
| Markdown 展示        | TanStack Markdown                                      | 当前入口 `src/pages/minimax/ChatMessage.tsx`；流式解析与消息状态分离                              |
| 只读代码高亮         | TanStack Highlight                                     | `src/lib/code-highlight.ts`、`src/components/ui/code-highlight.tsx`；按需注册语言                 |
| 可编辑代码           | CodeMirror                                             | `@uiw/react-codemirror`；与只读高亮职责不同                                                       |
| 提示与错误           | UI SDK Toast + `OverlayHost` 适配层 + 共享反馈          | `src/components/ui/toast.tsx`、`src/lib/toast.ts`、`src/lib/feedback.ts`；查询失败优先 `QueryErrorState` |
| 确认对话框           | `ConfirmProvider` / `useModals`                        | 不新增 `window.confirm`、`alert` 或独立全局确认状态                                               |
| 文件导入             | `FileDropzone`                                         | 点击、键盘和拖拽共享校验；保留 Tauri 路径授权                                                     |
| IPC 与错误契约       | 类型化领域 API + `invokeCommand`                       | `src/lib/tauri-commands.ts` 或领域 `*-api.ts`；DTO 由脚本生成                                     |
| 质量检查             | Vitest + Testing Library、Rust tests、ESLint、Prettier | 按影响范围运行检查；原生、真实网络和视觉分别验收                                                  |

版本以锁文件为准，本文不重复维护版本号。

## 3. 状态所有权

“状态统一为 TanStack Store”只适用于跨组件客户端会话状态，不能替换所有 React 状态或 Query 缓存。

| 判断条件                         | 所有者                                | 示例                                                  |
| -------------------------------- | ------------------------------------- | ----------------------------------------------------- |
| 只供当前组件交互使用             | React                                 | 弹窗开关、悬停、拖动预览                              |
| 是需要校验、提交、重置的字段集合 | TanStack Form                         | 设置编辑器、配置数组、带保存基线的表单                |
| 是外部可重新读取的数据           | TanStack Query                        | 配置、云实例列表、资产目录快照                        |
| 是跨组件共享的客户端意图或会话   | TanStack Store                        | 数据集 scope、实验会话、跨页任务展示状态              |
| 来自浏览器、原生或第三方运行时   | 适配器 + `useSyncExternalStore`       | 媒体查询、Windows 偏好、外部面板实际可见性            |
| 是持久化业务记录或机密           | Rust 配置 / 文件 / Credential Manager | 配置、实验记录、凭证；Store 和 Query 不承担持久化保证 |

- Context 分发服务、scope 和稳定依赖，如主题、确认服务与表单上下文；不承载高频大体积业务状态。
- 每份可变业务数据只有一个可写所有者。不维护 Query、Store 和组件三份副本，再用 Effect 相互同步。
- 派生值直接计算；Effect 负责外部同步、订阅和取消。异步任务保留请求身份、过期响应检查、取消、资源释放和串行保存语义。
- Store 须声明组件、scope、会话或应用生命周期。页面卸载不能无意取消模块拥有的后台任务。
- `useSyncExternalStore` 是外部订阅桥接手段，不是业务 Store 默认实现。迁移手写订阅器时先替换发布层，不同时改写任务调度。
- 不用 Form 包装每个即时开关、搜索框和播放器控件；需要字段集合校验、提交或保存基线时进入 Form 边界。
- `localStorage` 仅保存非敏感界面偏好或明确可恢复草稿；处理损坏值，按领域集中键名、默认值和序列化，不作为响应式状态或第二套后端配置。

## 4. 图标、图表、动效和控件

### 图标

功能图标使用 Segoe Fluent Icons 具名导入，尺寸用 `size-*`，颜色用 `currentColor` 与语义 token。Windows 10 回退 Segoe MDL2 Assets；纯图标按钮须有可访问名称。导航和可见性设置复用工具图标映射。Logo、素材、文件预览和数据图形不属于功能图标。

### 图表

通用折线、柱形、散点、面积和环图使用 TanStack Charts；优先扩展共享模型，避免每页维护坐标轴、Tooltip 和选择状态。零值、缺失值和非有限值不可混同。图表、表格和导出必须声明数据范围、单位及版本。

分页和虚拟化不能隐式截断统计范围。跨视图选择共享稳定业务 ID；共享图表现有行索引回调须在消费边界映射回当前数据或源范围，不能当作跨排序、跨数据版本的长期身份。

以下是职责例外：

- 正则结构图、向量投影、Trace 时间轴及证据关系：允许 SVG / Canvas，保留领域坐标和交互语义。
- 图像掩膜编辑：React Konva；图像处理和标注不是统计图表。
- 单值额度环和音频波形：允许局部 SVG，不为简单形状强加统计模型。
- 独立导出的 HTML / SVG 报告：保持自包含，不依赖应用运行时。
- Recharts 仅用于 `tests/fixtures` 的历史对照，不进入 `src` 生产依赖图。

### 动效

组件进入、退出、列表和布局编排使用 Motion；简单 hover / focus / pressed 颜色过渡和持续加载状态允许 CSS。统一参数、减少动态效果策略和交互行为，不要求每条 CSS transition 改写为 Motion。

默认参数为 `DURATION.micro`、`DURATION.ui`、`EASE.expoOut`、`ENTER_Y`、`STAGGER_MS`。主窗口和语音浮窗启动前调用 `applyMotionTokens()`，将同一组参数发布为 CSS 变量；独立预览入口需要同样初始化。需要不同时间或曲线时先定义有用途说明的共享 token，不在业务页面重复硬编码。React 使用 `useWindowsReducedMotion`；CSS 同时处理媒体查询和 `data-windows-reduced-motion`。减少动态效果时仍保留文字状态和操作反馈。

### 控件

普通按钮、复选框、输入和选择器使用 `components/ui`。原生元素允许存在于共享控件内部、隐藏文件输入、range / color 等专用控件、标题栏和图节点中，不能一概判为违规。自定义可见控件须明确热区、焦点、禁用、键盘和高对比度行为。

通用控件的行为、ARIA、焦点与键盘由 `@ui-sdk/react` parts 提供；颜色、尺寸、材质和动效仍由 Tailwind 与 Windows token 提供。业务页面只从 `src/components/ui/` 导入，不直接引用 SDK parts；使用前先读 `node_modules/@ui-sdk/react/docs/llms.txt`，对应组件读 `docs/components/<name>.md`，自建 primitive 再读 `core.md` 与 `rendering.md`。不引入 `@ui-sdk/core/web.css`；浮层使用浏览器 top layer，需检查父级选择器和事件冒泡。迁移期 Radix/shadcn 仅作待清退存量，禁止新增；`@ui-sdk/react` 与 `@ui-sdk/core` 锁定同一精确版本（当前 `0.1.0-beta.24`），不使用 `^`。

`NativeSelect` 是兼容原生 value / change 契约的适配器：单选保留原生表单值与 change 语义，可见弹层复用项目 `Select`；多选 / listbox 保留原生 `<select>`。复杂列表直接使用 `Select`（UI SDK Select 行为层）。

## 5. 数据访问、调度与反馈

- 页面调用类型化领域函数；领域函数调用 `invokeCommand`，统一 `CommandError`。Channel、事件监听和二进制返回在领域边界封装。不要继续在 JSX 文件中拼命令名、声明临时返回类型和解析后端错误。
- DTO 生成只验证类型契约是否更新；`invokeCommand` 仍接受字符串命令名，不能宣称全部 IPC 名称和参数已有编译期校验。
- Query 负责缓存、刷新、重试和失效；Store 负责客户端任务阶段与意图。模型会话、租约和下载控制器不是普通可重读数据，不直接改为 Query 自动重试。
- 写入成功后失效相关 Query；不能将旧缓存显示为新的确认结果。破坏性操作不自动重试。
- Pacer 控制调用密度，不替代 AbortController、任务队列、轮询、超时和 rAF。流式事件可合并通知，不丢数据、不改变保存顺序。
- 操作提示通过 `feedback.ts` / `toast.ts`；字段错误靠近字段，查询错误保留重试入口。旧结果、数据范围变化、覆盖、删除和外传后果直接显示，不仅放 Tooltip 或短暂 toast。

## 6. 本轮收敛记录

### 状态、缓存与 IPC

- NLP 文本工作区、页面资源、Tokenizer 下载和检索探索会话使用 TanStack Store，保留 scope、历史回放和切页后的后台任务。
- Embedding 推理状态、内存会话、租约、实验记录与实验任务，Tokenizer benchmark、Unicode 数据集任务、EC2 跟踪、端口监控和工作区恢复的状态发布层使用 Store；计时器、Worker、串行写入和取消控制器继续由原领域模块拥有。
- Embedding 资产目录由 Query 持有唯一缓存、错误和加载状态。普通读取由 Query 去重；显式 verify 在已进行的读取之后执行，同时到达的 verify 共用一次校验。失败保留上次目录，fingerprint 变化继续使模型会话失效。
- PDF 授权读取、原生选择器、启动附件与文件定位集中于 `src/lib/pdf-api.ts`；应用更新与进度通道在 `app-update-api.ts`；任务中心订阅、诊断、采样和取消在 `task-center-api.ts`；向量目录与删除在 `vector-pages.ts`。视图调用领域函数，领域 API 使用统一错误包装。

### 控件、动效与偏好

- 生产源码中普通原生 checkbox 已替换为共享 `Checkbox`，覆盖 Trace、素材、模型文件、LLM benchmark 和聊天设置。模型仓库全选保留 indeterminate，原有禁用、数量上限和后果提示继续生效。
- 侧栏与额度环复用 Motion token。主窗口、语音浮窗及已更新预览入口通过 `applyMotionTokens()` 初始化 CSS 参数；聊天设置、资源关系图和公共控件过渡复用这组变量。Tailwind 默认过渡与 `duration-ui`、`duration-micro`、`ease-fluent` 工具类也连接同一来源，替换业务与共享控件的固定时长和独立曲线，并保留减少动态效果分支。
- Agent Trace 偏好集中于 `src/lib/agent-trace/preferences.ts`；语音设置与已保存音色集中于 `src/lib/minimax-preferences.ts`。沿用既有存储键，保留损坏值回退与存储失败时的内存操作。

### 命名与约束

- `WindowsGlyph` / `windows-glyph.tsx` 更名为 `ShellIcon` / `shell-icon.tsx`；`HistRecharts` / `HistRecharts.tsx` 更名为 `HistogramCharts` / `HistogramCharts.tsx`，生产与预览引用同步更新。
- 当前 Tauri 通用约定不再声称“当前 2.11”；历史验证记录保留日期语境。
- ESLint 禁止生产导入 Recharts，禁止页面与组件直接导入原始 `invoke` 或通用 `invokeCommand`，禁止在该层手写普通原生 checkbox。第三方源码与历史夹具不按业务页面处理。

### 有意保留的订阅边界

- `src/app/page-agent.ts` 反映第三方面板真实生命周期，继续作为外部订阅适配器。
- `src/lib/minimax-chat.ts` 的控制器保证每个流片段立即更新同步 snapshot，而视图通知通过 Pacer 合并；普通 Store 直接通知会改变该协议。保留控制器订阅 API 和现有频率、取消、检查点保存测试，不将其作为新增通用业务 Store 的模板。
- `src/lib/visual/workspace.ts` 管理带像素内存预算的资源注册表、按参数订阅和资源接收协议。继续通过既有工作台 hook 暴露，不复制到全局 Store；像素身份、单次领取和按参数通知属于这个领域边界。

这些保留项是明确的专用协议，不表示所有外部订阅均应迁移，也不允许新增任意的手写业务通知集合。

### 验证边界

表格入口审计与 IPC DTO 检查继续执行。新增回归覆盖目录请求去重、verify 排序、失败保留目录、租约、下载切页与晚到事件、偏好存储失败、PDF 授权顺序及二进制、更新进度与错误、报告复选框标签及空格键。既有任务、表单、模型、语音和窗口测试按影响补跑。

本轮类型检查、生产源码 ESLint、修改文件格式、生产构建、表格入口审计和 IPC DTO 检查通过。新增 12 项行为回归已通过；大批相关回归有 32 个文件通过，随后补跑 7 个文件、28 项全部通过，包含该批未完成的文件与新修改的监控、恢复和任务中心路径。

开发环境曾发生 forks / threads worker 启动超时，另有一个测试受到 CLI 默认 5 秒超时影响；后续使用 `vmThreads` 单工作线程，并采用仓库测试脚本原有的 30 秒超时完成补跑，没有修改测试断言。浏览器验证曾出现连接断开和空白页，不能报告已完成视觉验收。原生 WebView2、实际更新安装、模型下载与云操作仍需独立验收。

## 7. 变更验收

新增或修改功能先确认默认入口，并执行仓库 Intent 检查。评审须回答：状态由谁持有，数据范围是什么，任务由谁取消，错误在哪里显示，是否保留键盘和 Windows 偏好。

- 文档修改：检查链接、格式和源码描述，不因文字修改重跑全量应用测试。
- UI / 状态 / 数据层修改：按影响运行类型检查、相关 lint 和行为测试；涉及表格或 IPC 时补跑契约检查。
- 构建只证明打包；视觉、原生窗口、真实网络、模型推理和云操作分别报告证据。
- 迁移完成后更新差异清单；移除例外前证明统一入口已覆盖其职责，不以文档更新代替代码迁移。
