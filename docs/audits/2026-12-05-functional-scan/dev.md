# 开发 / 工具链类页面功能体检（只读审计）

- 审计对象：D:\PlayGround\lml-tool（Tauri 2 + React 19 + TS，Windows Only）
- 审计日期：2026-12-05
- 审计范围：`src/pages/toolchains/*`、`src/pages/LlmBenchmarkPage.tsx`、`src/pages/DecisionLabPage.tsx`、`src/pages/DshPluginsPage.tsx`、`src/components/dsh-plugins/*`，以及这些页面实际复用的 `src/components/development/*`
- 审计方式：只读源码 + 后端命令实现交叉核对；未运行 npm/cargo/构建/测试，未修改 `src/`、`src-tauri/`、`tests/`
- 说明：任务清单中的 `src/components/toolchain` 与 `src/components/mirrors` 在当前工作区是空目录（0 个文件），因此按实际复用关系审计了 `src/components/development/*`；`src/components/dsh-plugins/*` 正常审计。

## 一、范围与文件清单

### 1.1 指定页面

| 文件 | 行数 | 路由 / 入口 | 本次结论 |
| --- | ---: | --- | --- |
| `src/pages/toolchains/ToolchainsLayout.tsx` | 10 | `/toolchains/*` 壳层 | 无明显问题 |
| `src/pages/toolchains/ToolManagementPage.tsx` | 753 | `/toolchains/install` | 结构完整；操作完成/失败反馈不足 |
| `src/pages/toolchains/DiagnosticsPage.tsx` | 198 | `/toolchains/dev` | 整体良好；问题严重度仅靠颜色区分 |
| `src/pages/toolchains/SourceDownloadsPage.tsx` | 555 | `/mirrors` | 预览→应用流程可靠；恢复失败提示在弹窗背后 |
| `src/pages/toolchains/PodmanImagesPage.tsx` | 197 | `/assets/images` | 核心可用；离开页面会静默取消下载 |
| `src/pages/LlmBenchmarkPage.tsx` | 662 | `/tools/llm-benchmark` | 整体质量高；轮询 IO 与历史加载态两处 |
| `src/pages/DecisionLabPage.tsx` | 564 | `/tools/decision-lab` | 功能完整；长请求不可取消、渲染期重算偏重 |
| `src/pages/DshPluginsPage.tsx` | 584 | `/dsh-plugins` | 问题最集中；1 个会卡住安装主流程的令牌 bug |

### 1.2 DSH 插件组件（全部读完）

`src/components/dsh-plugins/`：`PluginTable.tsx`(222)、`PluginDetail.tsx`(133)、`PlanPreview.tsx`(178)、`RunTimeline.tsx`(101)、`SettingsPanel.tsx`(115)、`ProfileSwitcher.tsx`(77)、`SnapshotList.tsx`(54)、`selection.ts`(33)。

### 1.3 页面实际复用的共享组件与支撑代码

- `src/components/development/`：`WorkbenchControls.tsx`(102)、`VersionPicker.tsx`(137)、`RawOutputDialog.tsx`(53)、`SourcePresetPicker.tsx`(80)、`CustomSourceLibrary.tsx`(248)
- `src/components/layout/`：`EmptyState.tsx`、`QueryErrorState.tsx`、`PageSkeletons.tsx`、`ToolPageHead.tsx`、`PageShell.tsx`
- `src/hooks/useDevelopmentWorkbench.ts`、`src/lib/development-workbench.ts`、`src/lib/development-workbench-api.ts`、`src/lib/command-error.ts`、`src/lib/feedback.ts`、`src/lib/podman-images.ts`、`src/lib/llm-benchmark.ts`、`src/lib/decision-lab.ts`、`src/lib/dsh-plugins-api.ts`、`src/lib/tauri-commands.ts`
- 后端只读核对：`src-tauri/src/commands/development_workbench.rs`、`src-tauri/src/commands/dsh_plugins.rs`、`src-tauri/src/dsh_plugins/mod.rs`、`src-tauri/src/commands/llm_benchmark.rs`、`src-tauri/src/commands/decision_lab.rs`、`src-tauri/src/toolchain/workbench/inventory.rs`

## 二、结论摘要

共记录 20 条可执行问题：**P0 0 条，P1 3 条，P2 17 条**。整体上这批页面已有较好的确认/预览/回滚意识（工具管理的预览令牌、软件源的 before/after 预览、插件安装的 AlertDialog 与快照），问题集中在「后台任务与页面生命周期」「DSH 插件安装状态一致性」「长时间操作反馈」三类。

- **DSH 插件更新**：主流程存在一个选择顺序触发的确认令牌 bug，可导致安装永远报“确认已过期”；首屏还会把加载中误报成空列表。其余是预览/安装一致性、批量确认信息不足、快照读取失败被吞等。
- **决策模型试验台**：错误分类、概率校验、输入预览都较完整；最影响体验的是最长 300 秒的请求无法中止，以及每次输入都重建完整请求（含图片 base64）造成卡顿。
- **接口压测**：页面结构、空态、错误态、导出都比较完整；两个问题是运行期间每秒全量读取历史报告，以及历史页签缺少加载态。
- **软件源与下载**：预览→确认→应用与备份恢复链路清楚；但“预览恢复”失败时错误被渲染在模态框遮挡的页面层，用户看不到任何反馈。
- **容器镜像**：下载/取消/进度/清理说明齐全；但页面卸载会自动取消正在进行的下载，且没有提示。
- **工具管理 / 环境诊断 / 工具链壳层**：工具管理缺操作完成后的成功/失败回执；环境诊断的问题严重度只靠颜色区分；壳层无明显问题。

## 三、逐条问题

### D1 · P1 · DSH 插件安装的确认令牌按未排序插件名生成，选择顺序一变安装必然失败

- 位置：`src/pages/DshPluginsPage.tsx:242`、`:251`、`:253-254`；`src-tauri/src/commands/dsh_plugins.rs:63-66`；`src-tauri/src/dsh_plugins/mod.rs:740-758`、`:800-802`。
- 现象：前端用 `Array.from(selected)` 生成 `plugins`，先用同一顺序请求 `dsh_plugins_apply_token`，再提交 `dsh_plugins_apply`。后端 `apply()` 先经 `canonical_plugins()` 排序、去重，再用排序后的列表校验令牌；令牌命令则使用前端原始顺序。两者只有在 `selected` 恰好按名字升序时才一致。
- 影响：只要用户在清单里取消再勾选某一项、或用详情对话框给非“可更新”插件指定目标版本（会把名字追加到 Set 末尾），`selected` 顺序就不再是字典序，安装会被拒绝并显示“确认已过期：界面状态可能已变化，请重新确认”；用户重复点击仍失败，主流程被卡死。
- 建议：前端在生成令牌和提交前统一 `const plugins = [...selected].sort()`；后端 `apply_confirm_token` 也应对插件名做同样的排序/去重（或由 `canonical_plugins` 反向校验），让令牌语义与执行语义一致。
- 工作量：S。风险：低。

### D2 · P1 · DSH 插件页首屏把“正在读取”显示成“没有可显示的插件”

- 位置：`src/pages/DshPluginsPage.tsx:119-154`、`:177`、`:418-436`；`src/components/dsh-plugins/PluginTable.tsx:178-185`。
- 现象：首次进入页面时 `inventory` 为 `null`，`rows` 取空数组；`PluginTable` 对空数组直接返回“没有可显示的插件”虚线框。此时 `checking` 为 true，清单命令还在访问 registry/读取 profile，可能持续数秒；页头计数同时显示“0 个插件 · 0 可更新”。
- 影响：用户会认为 profile 里没有插件或页面坏了，而不是正在检查；这是首屏最容易误解的状态。
- 建议：给 `PluginTable` 增加 `loading` 或空态文案参数；`checking && !inventory` 时显示骨架/“正在检查插件版本…”（可用 `PageSkeletons` 的 `TableRowsSkeleton`），加载完成后再显示筛选空态；同样在 `checking` 时禁用勾选与“预演选中”。
- 工作量：S。风险：低。

### D3 · P1 · 容器镜像下载中离开页面会静默取消任务

- 位置：`src/pages/toolchains/PodmanImagesPage.tsx:29-34`；`src/lib/podman-images.ts:18-30`。
- 现象：`useEffect` 的清理函数在组件卸载时无条件调用 `cancelPodmanOperation(jobRef.current)`，不询问、不提示；SPA 路由切换、点击侧栏其他工具都会卸载页面。页面自身没有 `setDesktopTask`，也没有任何“后台任务仍在运行”的入口。
- 影响：用户下载数 GB 镜像时切到别的页面，下载被直接取消；再回来任务已不存在，只能从头开始。工具管理页对后台命令明示“离开页面不停止后台命令”（`ToolManagementPage.tsx:498-500`），两个长任务页面的行为不一致，更易让用户误判。
- 建议：把任务 id/进度提升到模块级 store（可参考 `src/lib/decision-lab.ts` 的 store 模式），卸载不清任务；用 `setDesktopTask` 暴露运行状态，回到页面时恢复进度；仅在用户点击“取消任务”或应用退出时取消。若确实要取消，至少先弹确认并把“离开即取消”写进页面说明。
- 工作量：M。风险：中（需同时处理后端任务/清理时机）。

### D4 · P2 · 决策试验台的最长 300 秒请求无法取消

- 位置：`src/pages/DecisionLabPage.tsx:316-331`；`src/lib/decision-lab.ts:389-413`；`src-tauri/src/commands/decision_lab.rs:85-112`。
- 现象：`lab.run()` 直接 `await invokeModelToolchain("run_decision_experiment")`，期间只有“请求中…”和“正在等待接口响应，最长 X 秒”文本；后端命令没有取消通道，也没有 cancel 命令。
- 影响：用户填错地址/模型时只能等 300 秒超时或关闭应用；无法中止的等待是这类实验台最常见的挫败点。
- 建议：为 `run_decision_experiment` 增加取消（如 `cancel_decision_experiment` + 请求中止/select），页面在运行中显示“停止等待”按钮；至少把超时上限调低并允许中止 UI 等待（明确提示“请求仍在后台”）。
- 工作量：M。风险：中（需要后端请求取消路径）。

### D5 · P2 · 决策试验台每次输入都重建并序列化完整请求（含图片 base64）

- 位置：`src/pages/DecisionLabPage.tsx:288-294`；`src/lib/decision-lab.ts:103`、`:214-216`。
- 现象：`preview` 在每次渲染时都会执行 `buildDecisionPayload(draft)`，后者会对整个 payload 做一次 `JSON.stringify` 和 `TextEncoder.encode` 做大小校验；随后 `requestPreview` 再序列化一次。`changed` 还会对 `draft` 与 `selected.draft` 各做一次 `JSON.stringify`（图片 dataUrl 也在内）。这些计算不受 `当前输入 JSON` 是否展开影响。
- 影响：接入图片（SystemOne 最多 32 MiB 请求）后，编辑任意字段/问题都会在每次按键时扫过多兆 base64 字符串，出现明显输入延迟；同时 20 条运行记录各存 `draft` 与 `payload`，内存占用也会叠加。
- 建议：把 `preview` 移入只在 `<details>` 展开时挂载的子组件，或做 200-300ms debounce；`changed` 改为轻量比较（排除 `images[].dataUrl`，或维护显式 dirty 标记）；`buildDecisionPayload` 的大小校验可用缓存结果，避免每次重新编码。
- 工作量：S/M。风险：低。

### D6 · P2 · 软件源“预览恢复”失败时错误显示在模态框背后，用户看不到反馈

- 位置：`src/pages/toolchains/SourceDownloadsPage.tsx:346-356`、`:402-406`、`:466-505`、`:492-500`。
- 现象：`restore()` 的 catch 只调用页面级 `setError(String(error))`；此时备份对话框仍然打开，而错误 Alert 渲染在页面正文顶部，被模态遮罩挡住。成功时对话框关闭并打开预览，失败时视觉上什么也没发生。恢复按钮也没有局部 loading 文案，`busy` 期间只变灰。
- 影响：用户点击“预览恢复”无反应，会重复点击或误以为已成功；这是典型的失败后无反馈。
- 建议：在备份对话框内维护局部错误状态并在列表上方展示；恢复按钮加 spinner/“正在生成预览…”；备份列表在 `backups.isPending` 时显示加载态（当前直接渲染空列表），并在关闭对话框时清除错误。
- 工作量：S。风险：低。

### D7 · P2 · DSH 插件“预演”与“实际安装”的输入可能不一致（未保存规则 + 过期计划）

- 位置：`src/pages/DshPluginsPage.tsx:192`、`:200-209`、`:251-260`、`:423-435`、`:518-527`；`src-tauri/src/dsh_plugins/mod.rs:482-486`、`:938-954`。
- 现象：`runPlan()` 把当前 `settings`（可能尚未保存）传给 `plan`，后端用这些值覆盖磁盘设置生成计划；`apply()` 只传 profile/plugins/targets，后端 `run_install()` 重新 `load_settings()`，用磁盘上的旧设置计算可更新集合与 target。另外，用户在清单页改变勾选后 `plan` 不会失效或提示，工作区仍显示旧预演，直到手动“预演选中”。规则对话框的“取消”只关闭弹窗，不恢复 `settings`，未保存改动会继续参与后续预演但不参与安装。
- 影响：用户可能按预览看到的版本/进程停启策略确认安装，实际执行却按旧规则重算；或者预览 3 项、实际安装 5 项。属于预览与执行语义不一致，容易造成“装错了”的信任问题。
- 建议：二选一——(a) 修改规则后必须先“保存规则”才允许预演/安装（dirty 时禁用并提示），或 (b) 让 apply 接收并校验与 plan 相同的设置快照；selection/settings 变化时清空 plan 或标记“预演已过期，请重新预演”，安装按钮改为“重新预演并安装”。“取消”按钮应恢复打开对话框前的设置。
- 工作量：M。风险：中（涉及前后端契约）。

### D8 · P2 · DSH 批量安装确认只显示数量，默认还全选所有可更新项

- 位置：`src/pages/DshPluginsPage.tsx:142`、`:543-561`。
- 现象：`check()` 完成后 `setSelected(new Set(nextPlan.changes.map(...)))`，默认把所有可更新插件都勾上；点击“安装 N 项”后的 AlertDialog 标题只有“安装 {N} 个插件更新？”，正文只说明快照/停进程/校验，不列出将安装的插件名和目标版本。
- 影响：这是会改写 `package.json`、锁文件并重启进程的批量操作，用户看不到自己到底批准了哪些插件，误点确认的代价较高（虽然可回滚）。
- 建议：确认框列出最多 N 个“插件 当前→目标”，超出部分给出“查看全部”或滚动列表；默认勾选改为空或保留用户上次选择（至少不要把“全选”作为安装页的默认动作）。
- 工作量：S。风险：低。

### D9 · P2 · DSH 安装进行中离开页面后完全没有进度与完成通知

- 位置：`src/pages/DshPluginsPage.tsx:101-108`、`:240-273`；对照 `src/hooks/useDevelopmentWorkbench.ts:36-57`。
- 现象：`apply()` 通过 Tauri Channel 更新组件内 `events`/`phase`/`result`；卸载后 `mounted.current` 为 false，后续事件被丢弃。页面没有 `setDesktopTask`，安装完成/失败也不会 toast。重新进入页面会重新 `check()`，看不到本次运行的摘要（只能从快照列表猜）。
- 影响：npm/pnpm 安装可能持续数分钟，用户切走再回来就不知道是否还在跑、成功还是失败；与工具管理页的后台任务提示能力不一致。
- 建议：接入 `setDesktopTask`（或全局任务中心）标记运行中/完成/失败；完成后 `toast.success/error`；把最近一次运行结果提升到 page 外或持久化，回来可恢复 RunTimeline。
- 工作量：M。风险：低。

### D10 · P2 · DSH 快照读取失败被当成“没有快照”，回滚按钮还会静默无效

- 位置：`src/pages/DshPluginsPage.tsx:110-117`、`:451-455`；`src/components/dsh-plugins/SnapshotList.tsx:22-24`。
- 现象：`refreshSnapshots()` 的 catch 直接 `setSnapshots([])`，列表随后显示“还没有快照；安装前会自动创建”；`RunTimeline` 的“回滚到这次快照”只做 `snapshots.find(item => item.id === result?.snapshot)`，找不到就 return，没有任何提示或禁用。
- 影响：快照读取失败时用户以为没有可回滚点，可能放弃本可恢复的路径；按钮点不动会让人怀疑页面卡死。
- 建议：快照读取失败保留错误状态并在列表/回滚区显示可重试提示；“回滚到这次快照”直接携带 `result.snapshot` 进入确认框（后端只需 id），不要再依赖已加载列表。
- 工作量：S。风险：低。

### D11 · P2 · DSH 插件详情把版本查询失败静默显示为“没有版本”

- 位置：`src/components/dsh-plugins/PluginDetail.tsx:34-47`、`:106-108`。
- 现象：`getDshPluginVersions` 的 `.catch(() => setVersions([]))` 丢弃错误；下拉显示“读不到版本列表，将安装 registry 最新版。”，与 registry 确实没有额外版本的语义混在一起；没有重试入口。
- 影响：断网/registry 超时时用户以为“只有最新版”，直接安装可能与预期版本不符；也无法就地重试。
- 建议：区分 `error` 与空列表，显示错误原因并提供“重试”；失败时禁用版本下拉（或明确标注“使用最新版”是保底行为）。
- 工作量：S。风险：低。

### D12 · P2 · DSH“检查更新”进行中修改勾选会被结果覆盖

- 位置：`src/pages/DshPluginsPage.tsx:119-154`、`:142`；`src/components/dsh-plugins/PluginTable.tsx:63-80`。
- 现象：`checking` 期间 `PluginTable` 的复选框没有 disabled，用户可以继续勾选/取消；`check()` 在 `getDshPluginPlan` 返回后执行 `setSelected(...)`，无条件用计划结果覆盖用户在此期间的选择（筛选/行高亮同理）。
- 影响：用户刚做的选择凭空消失，很难理解是哪一步被覆盖的。
- 建议：`checking` 期间禁用选择与筛选，或记录选择版本号，只在用户未操作时应用自动全选；至少不要覆盖用户手动改动过的选择。
- 工作量：S。风险：低。

### D13 · P2 · DSH profile 选择器永远不会出现第二个选项（半成品 UI）

- 位置：`src/pages/DshPluginsPage.tsx:79`、`:166`、`:310-321`；`src/components/dsh-plugins/ProfileSwitcher.tsx:23-30`、`:48-74`。
- 现象：`profiles` 只被赋值为 `[{ path: saved.profile, label: "当前 profile" }]`，没有任何命令列出其它 profile；`ProfileSwitcher` 在 `options.length <= 1` 时直接渲染静态路径文本，因此其 listbox 分支永远不可达。后端也没有 profile 列表命令。
- 影响：若用户有多个 DSH profile，页面上无法切换（与组件注释“只在检查阶段可切换”不符）；若不打算支持，则这段组件能力属于死代码。
- 建议：明确产品取舍——需要切换就新增后端命令枚举 `DSH_HOME/profiles/*` 并填充 `profiles`，同时补齐 listbox 的点击外部关闭/Escape/方向键；不需要就从页面移除 `ProfileSwitcher` 的交互代码与文案。
- 工作量：M（新增命令）或 S（移除）。风险：低。

### D14 · P2 · 接口压测运行期间每秒全量读取并解析最多 20 份历史报告

- 位置：`src/pages/LlmBenchmarkPage.tsx:451-455`；`src-tauri/src/commands/llm_benchmark.rs:196-245`。
- 现象：`history` 的 `refetchInterval` 在有 running 记录时设为 1000ms；`list_llm_benchmarks()` 每次都从磁盘读取最近 20 个 JSON（上限 64 MiB）、逐个反序列化、合并内存中的活动 run，再把完整 `samples`（最多 8×1000 条/次）序列化回前端。页面只用其中最新一条的实时数据。
- 影响：长压测期间每秒产生一次磁盘全量读取 + IPC 大对象，资料多或样本多时会造成 CPU/内存抖动，并拖慢正在跑的结果页图表。
- 建议：拆分接口——运行中只返回轻量活动摘要（状态/进度/汇总，或改用 Tauri Channel 推增量），历史列表延迟到打开“历史对比”时再读；或给 list 增加 `since/activeOnly` 参数并缓存已解析的旧报告。
- 工作量：M。风险：中。

### D15 · P2 · 接口压测“历史对比”在加载中显示“尚无历史记录”

- 位置：`src/pages/LlmBenchmarkPage.tsx:625-657`、`:451-455`。
- 现象：历史页签只处理 `runs.length === 0`，没有处理 `history.isPending`/`isFetching`；首次进入或刷新时先显示“显示最近 20 份报告……”和“尚无历史记录。”，随后才出现列表。同样，运行结果页签在 `run` 尚未加载时显示“尚无测试结果”。
- 影响：报告读取涉及磁盘反序列化，慢盘/大报告时用户会先看到错误的空态；虽然会自动恢复，但首屏信息是误导性的。
- 建议：`history.isPending` 时显示行级骨架或“正在读取历史报告…”；只有 `isSuccess` 且为空时才显示空态。
- 工作量：S。风险：低。

### D16 · P2 · 两处长日志区无法用键盘滚动，安装日志也不播报

- 位置：`src/pages/toolchains/ToolManagementPage.tsx:535-540`；`src/components/dsh-plugins/RunTimeline.tsx:78-98`。
- 现象：两个滚动容器都是 `max-h-* overflow-auto`，但都没有 `tabIndex`/焦点样式；`RunTimeline` 的日志列表只是 `<ol>`，没有 `role=log`/`aria-live`，仅阶段文本是 `aria-live`。工具管理日志有 `aria-label` 但同样不可聚焦。
- 影响：纯键盘用户无法完整查看安装/命令输出；读屏用户也听不到连续日志行（只能听到阶段变化）。
- 建议：给日志区加 `role="log"`、`aria-live="polite"`、非空时 `tabIndex={0}` 与 `focus-windows` 样式（仓库内 `RawOutputDialog`、PATH 区域已是此模式）；或者复用统一的“可键盘滚动证据区”包装。
- 工作量：S。风险：低。

### D17 · P2 · 接口压测与决策试验台的 API Key 输入未标记为敏感字段

- 位置：`src/pages/LlmBenchmarkPage.tsx:539-546`；`src/pages/DecisionLabPage.tsx:380-387`；对照 `src/pages/settings/config-forms/SecretInput.tsx:30` 与 AGENTS.md 的“敏感输入必须标 `data-agent-secret`；SecretInput 已内置”。
- 现象：两个页面都直接用 `<Input type="password">`，没有 `data-agent-secret`，也没有复用 `SecretInput`。
- 影响：UI SDK Agent 桥的读操作默认开放（`src/agent.ts:5-7`），未标记的输入值可能进入 Agent 快照/查询，违反仓库的敏感输入约定。
- 建议：改用 `SecretInput` 或至少给两个 Input 加 `data-agent-secret`；顺手检查页面其它凭据类输入。
- 工作量：S。风险：低（属安全约定，非功能阻断）。

### D18 · P2 · 环境诊断的问题严重度只用颜色区分

- 位置：`src/pages/toolchains/DiagnosticsPage.tsx:98-101`。
- 现象：错误和警告使用同一个 `AlertTriangle` 图标，仅用 `text-destructive` / `text-warning` 区分；issue 文本里没有“错误/警告”字样，Badge 只统计总数。
- 影响：色觉障碍用户或高对比度模式下无法区分严重度；“需要处理”列表失去优先级信息。
- 建议：在标题前加文字 Badge（“错误/警告”）或 `aria-label`，颜色只作为附加信息；必要时按严重度排序。
- 工作量：S。风险：低。

### D19 · P2 · 工具管理操作结束后没有成功/失败回执，失败日志默认折叠

- 位置：`src/pages/toolchains/ToolManagementPage.tsx:512-517`、`:595-604`。
- 现象：页头 Badge 只在“执行中”或“failed”时显示；操作成功（succeeded）后 Badge 直接消失，没有 toast。失败虽有页头 Badge，但操作记录里的 `<details>` 只对活动操作强制展开，失败条目的日志与原因回到折叠状态，用户必须点“操作记录”再展开。
- 影响：成功没有任何回执，用户只能靠工具状态是否变化来猜；失败只有一个“执行失败”标签，必须多两步才能看到错误原因，容易重复执行或忽略失败。
- 建议：操作从活动转为结束（succeeded/failed）时 `toast.success/error`（失败带首行原因）；让最近一次操作（尤其 failed）在操作记录中默认展开；页头保留最近一次成功结果一小段时间。
- 工作量：S。风险：低。

### D20 · P2 · DSH 插件版本缓存只在 HTTP 失败时才用，正常重复打开页面不会命中 15 分钟缓存

- 位置：`src-tauri/src/dsh_plugins/inventory.rs:80-81`、`:122-143`、`:508`；`src-tauri/src/dsh_plugins/registry.rs:26-58`。
- 现象：注释写的是“版本查询缓存 15 分钟：反复打开页面或反复预演时不再重复调用 pnpm”，但 `dist_info()` 的实现是先无条件 `registry::dist_tags()` 走 HTTP（每次新建 client、20 秒超时），只有请求 `Err` 时才 `read_cache()`；`write_cache()` 写入的缓存正常情况下永远不会被读取。`build_inventory` 对每个依赖顺序调用 `dist_info`。
- 影响：每次进入页面、每次“检查更新/预演”都会逐个插件请求 registry；插件多或网络慢时首屏/检查明显变慢，也放大了 D2 的误导空态时间。缓存注释与实现不符，会误导后续维护。
- 建议：确认期望策略后二选一——优先读 15 分钟内的缓存并后台刷新，或缩短 TTL 只在显式“检查更新”时强制刷新；同时修正注释。若坚持每次查询，至少并发查询并把进度显示给用户。
- 工作量：S。风险：中（缓存策略会影响版本新鲜度判断，需要与“检查更新”语义对齐）。

## 四、无法从代码确认的部分

1. **D1 未做运行验证**：按前端与后端两侧代码推断令牌不可能匹配（前端原始顺序 vs 后端排序），但本次约束下未运行桌面应用或测试，无法给出实际复现截图/日志。
2. **D3 的取消是否有意为清理临时归档**：代码没有注释说明；从产品一致性看更像缺失而非设计，但需作者确认，避免误改后留下孤儿临时文件。
3. **D13 是否计划支持多 profile**：后端没有 profile 列表命令，无法判断是产品未完成还是明确只支持当前 profile；报告按“半成品/待取舍”处理。
4. **D5/D14 的实际卡顿与 IO 量化**：未用大图片/大报告实测，结论来自代码路径与上限（32 MiB、64 MiB、每秒一次）；真实磁盘与窗口表现需桌面环境测量。
5. **无障碍与原生行为**：未做读屏、高对比度、DPI、原生键盘实测；D16/D18 为源码层结论。
6. **协议/服务侧语义**：决策 API 与 OpenAI Decisions Beta 的错误形态、Registry 超时表现等依赖外部服务，静态代码无法覆盖。

## 五、建议优先修的前 5 项

1. **D1（S）**：前端排序 + 后端令牌规范化，先恢复 DSH 插件安装主流程。
2. **D2（S）**：给 DSH 插件清单补加载态，避免首屏误报“没有插件”。
3. **D3（M）**：让容器镜像下载脱离页面生命周期，至少不要静默取消并给出后台任务入口。
4. **D6（S）**：把软件源恢复失败的错误放进模态框内，并给恢复操作局部 loading。
5. **D7（M）**：统一 DSH 预演与安装的设置/选择快照，避免预览和实际安装不一致。

紧随其后的是 D8（批量安装确认列出插件名）、D9（安装后台任务提示）、D10（快照失败与回滚空动作）、D14（压测轮询 IO）、D20（插件版本缓存未命中）。

## 附：已核对且未发现问题的方面

- 全部指定页面均使用 `PageShell`/`ToolPageHead`（嵌套在 `ToolchainsLayout` 下的页面正确避免重复壳层）。
- 危险操作基本都有预览或确认：工具管理卸载/更新走令牌预览，软件源修改走 before/after 预览，DSH 安装/回滚走 AlertDialog，自定义镜像删除有确认弹窗。
- 图标来自 `src/components/ui/fluent-icons`；纯图标按钮（决策试验台删除图片/问题、DSH 表格操作）均有 `aria-label`；表格基本使用项目 DataGrid/`DataGridScrollRegion`。
- 决策试验台已使用 `FileDropzone`，导入校验（数量、体积、格式）较完整；结果解析对概率和越界做了校验。
- 接口压测的取消、并发档位校验、导出（JSON/CSV/MD）、部分结果与完整记录的区别说明都较完整。
- 工具管理的版本表、`RawOutputDialog`、PATH 区域等此前已按仓库规范补过键盘焦点/语义，本次未重复报告。