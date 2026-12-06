# 应用壳、设置与语音输入功能体检报告

- 审计日期：2026-12-05
- 仓库：`D:\PlayGround\lml-tool`
- 审计范围：应用壳与导航、首页、设置页、智能输入法、导航/快捷键一致性
- 审计方式：只读代码审计（未修改源码、未运行构建、未运行 npm/cargo 命令）
- 报告性质：所有结论均标出代码位置；运行时表现未实测的部分集中放在文末「无法从代码确认」

## 一、范围与文件清单

### 应用壳与布局

`src/AppLayout.tsx`、`src/components/layout/AppSidebar.tsx`、`CommandPalette.tsx`、`TaskCenter.tsx`、`ErrorBoundary.tsx`、`RouteErrorPage.tsx`、`ConfirmProvider.tsx`、`PageShell.tsx`、`ToolPageHead.tsx`、`StatusBadge.tsx`、`EmptyState.tsx`、`QueryErrorState.tsx`、`PageSkeletons.tsx`、`TitleBar.tsx`、`WorkbenchKeyboard.tsx`、`SkipLink.tsx`、`RouteAccessibility.tsx`、`PageTransition.tsx`、`FetchProgressBar.tsx`、`WorkspaceRecovery.tsx`、`ToolConfigLayout.tsx`、`LabModeTabs.tsx`、`motion.tsx`。

辅助读取：`src/hooks/useAppShell.tsx`、`useKeyboardShortcuts.tsx`、`useAppShortcut.ts`、`useUnsavedChanges.ts`、`src/lib/config-events.ts`、`src/lib/query-client.ts`、`src/lib/feedback.ts`、`src/lib/toolbox-storage.ts`、`src/lib/command-items.ts`。

### 首页

`src/pages/HomePage.tsx`、`src/components/home/ModeMirrorFields.tsx`；为核对配置弹窗的脏状态，读取了 `src/components/env/EnvironmentScenesPanel.tsx`。

### 设置

`src/pages/settings/SettingsPage.tsx`、`SettingsSectionContent.tsx`、`settingsLazySections.ts`、`settingsConstants.ts`、`GeneralSettings.tsx`、`AppearanceSettings.tsx`、`LlmSettings.tsx`、`McpSettings.tsx`、`AgentIntegrationSettings.tsx`、`NetworkProxySettings.tsx`、`NlpCacheSettings.tsx`、`StorageSettings.tsx`、`ConfigBackupSettings.tsx`、`ConfigEditorPanel.tsx`、`CrashReportSettings.tsx`、`ActivityLogSettings.tsx`、`HealthCheckSettings.tsx`、`CliParitySettings.tsx`、`NavSyncSettings.tsx`；配置子表单 `config-forms/` 下的 Env、EnvProjects、Proxy、Network、Nav、Ec2、ImageGen、SecretInput、useValidatedConfigFormRef 与 schemas。

共用件：`src/components/settings/SettingsNav.tsx`、`SectionTabs.tsx`、`SettingsSaveBar.tsx`、`SettingsSection.tsx`、`SettingsRow.tsx`、`RadioOptionGroup.tsx`、`UnsavedChangesProvider.tsx`、`AppUpdateSection.tsx`、`WorkspaceRecoverySettings.tsx`。

### 语音输入

`src/pages/VoiceInputPage.tsx`、`src/pages/VoiceOverlayPage.tsx`、`src/voice-overlay.tsx`、`src/lib/voice-input.ts`；为确认状态轮询与窗口可见性，读取了 `src-tauri/src/voice_input/overlay.rs`、`service.rs` 的相关片段。

### 导航与快捷键

`src/lib/shortcuts.ts`、`src/lib/routes.ts`、`src/lib/nav-groups.ts`、`src/lib/command-items.ts`；关联 `src/main.tsx` 的路由组织。

### 既有规范基线

按根目录 `AGENTS.md` 与 `docs/engineering-standards.md` 判断：新页面用 PageShell + ToolPageHead、文件导入用 FileDropzone、表格用 DataGrid、危险操作确认、错误与后果直接显示、禁止新增 Radix/shadcn。未发现本次范围内新增第二套通用件；FileDropzone 例外是备份导入使用原生路径选择（需要把磁盘路径交给 Rust 解密，不能只传浏览器文件对象），因此不作为违规。

## 二、结论摘要

本次共记录 24 条可感知问题：**P0 0 条、P1 4 条、P2 20 条**。4 条 P1 集中在「离开/关闭时的未保存保护」「破坏性导入」「渲染错误后无法恢复」三类，建议优先修。

整体质量判断：

- **基础组件层质量较高。** PageShell、ToolPageHead、EmptyState、QueryErrorState、SettingsSaveBar、SettingsSection、DataGrid 的统一入口使用得当；设置表单普遍有 Zod 校验、未保存路由拦截和加载骨架，AppearanceSettings、CliParitySettings、TitleBar、SkipLink、WorkspaceRecovery 未发现需要列出的功能问题。
- **设置页的主要短板不是表单本身，而是失败恢复与页面生命周期。** NetworkProxy、NLP 缓存、崩溃目录、外部客户端接入在首屏读取失败后没有页内重试；备份导入成功后的页面状态也没有收束。
- **首页与智能输入法都有“编辑表单生命周期不完整”的问题。** 页面本身可用，但离开或关闭时可能静默丢掉用户输入。
- **全局壳存在两处体验噪声。** 查询轮询会持续触发顶部进度条；语音状态轮询频率高，隐藏悬浮窗也常驻轮询（后者需运行时确认 WebView 可见性行为）。
- **未审计**：NLP 工具箱、视觉工具箱及其图像实验室页面；仅在跨域复用点（如 HomePage 的 EnvironmentScenesPanel）做必要旁读。

## 三、逐条问题

### 1. [P1] ErrorBoundary 不随路由重置，一次页面渲染错误会让主内容区一直停在错误页

- 位置：`src/AppLayout.tsx:116-128`、`src/components/layout/ErrorBoundary.tsx:17-34`、`src/components/layout/RouteErrorPage.tsx:16-19`
- 现象：`ErrorBoundary` 包在 `<Outlet />` 外层，且没有 `key={pathname}` 或 `componentDidUpdate` 重置逻辑；`getDerivedStateFromError` 一旦把 `error` 写入 state，只有点击「重试」调用 `handleReset` 才会清空。侧栏仍可导航，但导航到健康页面后主内容仍是同一块 fallback。
- 影响：任意页面一次渲染异常后，整个工具区在本次进程内都不可用；「重试」只会重新渲染同一路由，确定性错误会再次抛出；用户只能重启应用。错误发生后也没有「返回首页」「重新加载」入口。
- 建议：给页面 ErrorBoundary 传入 `resetKey={pathname}`（或在外层以 `key={pathname}` 重挂载）；`componentDidUpdate` 检测 key 变化清空 error。fallback 增加「重新加载应用」和「返回工作台」，并把原始错误折叠到 `details`。
- 工作量：M；风险：低（只影响错误态恢复）。

### 2. [P1] 智能输入法的设置改动离开页面就丢失，没有未保存确认

- 位置：`src/pages/VoiceInputPage.tsx:129-139`、`:219-239`、`:494-657`、`:659-799`；未保存保护入口 `src/hooks/useUnsavedChanges.ts:3-9`
- 现象：`InputWorkbench` 用本地 `settings` state 编辑词典、词语替换、应用规则和高级开关；`dirty = JSON.stringify(settings) !== JSON.stringify(initial)` 只用于页头文案和保存按钮状态。页面没有 import/use `useUnsavedChanges`，`AppLayout` 的 UnsavedChangesProvider 因而收不到这里。
- 影响：用户编辑几十条应用规则或词典后，点侧栏切页或关闭窗口，修改会静默丢失；没有「尚未保存，是否离开」提示。保存按钮还固定在页头，编辑词典长列表时首屏看不到。
- 建议：`useUnsavedChanges(dirty)`；保存区改为 sticky `SettingsSaveBar` 或页脚固定条；切换 Tab 不丢状态（已是本地 state）但离开路由必须确认。保存成功后再清除 dirty。
- 工作量：S；风险：低。

### 3. [P1] 工作台「配置模式」对话框的草稿没有脏状态保护，关闭 X/Esc 会静默丢弃

- 位置：`src/pages/HomePage.tsx:450-479`、`src/components/env/EnvironmentScenesPanel.tsx:144-150`、`:167-176`、`:534-539`
- 现象：HomePage 的模式配置 Dialog 里，EnvironmentScenesPanel 用 `draft` state 编辑环境变量、镜像、代理、IP/DNS，只有点「保存模式配置」才写回；`onPointerDownOutside` 只阻止点外部关闭，Dialog 的 X 和 Esc 仍会关闭，父层没有 `onDirtyChange`/`useUnsavedChanges`。
- 影响：用户调整了映射、镜像或网卡配置但未保存，误按 Esc 或点 X 后改动全部丢失，且界面没有任何提示。
- 建议：由 EnvironmentScenesPanel 暴露 `isDirty`（与最近保存的 scene 比较），HomePage 的 Dialog 在 `onOpenChange(false)` 时弹确认；或复用 UnsavedChangesProvider。也可在关闭按钮旁显示「未保存」。
- 工作量：M；风险：中（需要计算配置对象深比较，避免每次 render 误报 dirty）。

### 4. [P1] 备份导入的「覆盖」模式没有二次确认，恢复入口只出现在一次性 toast 里

- 位置：`src/pages/settings/ConfigBackupSettings.tsx:158-181`、`:340-366`、`:167-177`、`:258`
- 现象：用户在预览后选择「覆盖（仅保留所选段，其余配置将被清空）」，按钮直接调用 `handleImport()`；没有 AlertDialog，也没有要求用户勾选「我知道会清空其它段」。导入前的自动备份路径只通过 `toast.info` 显示，几秒后消失，页面上没有常驻链接。
- 影响：一次误点即可清空未选中的全部配置段；虽然 Rust 会先自动备份，但用户在 toast 消失后难以找到备份文件，恢复成本高。
- 建议：`replace` 模式必须走 AlertDialog，明确列出「将清空哪些未选段」；成功后把 `pre_import_backup` 路径写入页内常驻提示并提供「打开备份目录」。
- 工作量：S；风险：低。

### 5. [P2] 备份导入成功后没有完成态，预览和确认按钮仍保留，容易重复导入

- 位置：`src/pages/settings/ConfigBackupSettings.tsx:158-181`、`:306-373`
- 现象：导入成功只弹一次 `toast.success`；`preview`、`importSections` 和密码输入都没有清空，`确认合并/覆盖导入` 按钮仍在，用户可再次点击。页面没有「已导入哪些段」「导入前备份路径」的常驻结果。
- 影响：toast 消失后页面没有任何成功痕迹，用户可能误以为未导入而重复执行；每次重复都会再生成一份自动备份，导入密码也长期留在输入框。
- 建议：成功后展示页内结果（导入段、备份路径、时间），清空预览与密码，按钮改为「重新选择备份文件」；提供「打开备份目录」。
- 工作量：S；风险：低。

### 6. [P2] 全局 FetchProgressBar 把轮询请求也当作加载，顶部进度条会周期性闪烁

- 位置：`src/components/layout/FetchProgressBar.tsx:7-16`、`src/pages/VoiceInputPage.tsx:61`、`src/pages/VoiceOverlayPage.tsx:30`、`src/components/layout/TaskCenter.tsx:99`、`src/pages/HomePage.tsx:104-109`
- 现象：`useIsFetching()` 统计所有处于 fetching 的 query；语音状态每 500ms 轮询、任务资源每 2s、HomePage lastRun 每 10s、悬浮窗每 150ms。每次轮询都会让计数从 0 变正再变 0，`NProgress.start()` / `done()` 随之反复执行。
- 影响：打开语音页期间顶部进度条每半秒闪一次，任务资源管理器打开时每两秒闪一次，容易被误认为应用在持续加载；也削弱真正首次加载时的进度提示可信度。
- 建议：改为只统计「非轮询/首次加载」的 query（给轮询 query 加 `meta: { background: true }`，`useIsFetching({ predicate })` 过滤）；或对 start 增加 250-400ms 延迟并在 done 时取消，避免短请求闪烁。
- 工作量：S；风险：低。

### 7. [P2] 语音状态轮询频率过高，并且会重渲染整页表单

- 位置：`src/pages/VoiceInputPage.tsx:59-67`、`:129-139`、`:246-869`、`src/pages/VoiceOverlayPage.tsx:30`、`src-tauri/src/voice_input/overlay.rs:3-20`、`:38-41`
- 现象：`VoiceInputPage` 的 `status` 每 500ms 轮询一次，`status` 在 `InputWorkbench` 顶层，因此每次返回都会重渲染整个设置页（包括最多 256 项词典、128 项规则的当前 Tab）；`dirty` 还在每次 render 做两次 `JSON.stringify(settings)`。悬浮窗页面以 150ms 轮询，但窗口在 `visible(false)` 创建，只在录音/反馈期间显示；隐藏后页面仍加载并运行查询（WebView2 是否把隐藏窗口报告为 `document.hidden` 需实测）。
- 影响：空闲打开语音页就有 2 次/秒 IPC 与全页 render；录音期间 6-7 次/秒的悬浮窗轮询与主页 2 次/秒叠加。长时间停留会增加 CPU/电量消耗，并让词典/规则列表频繁参与协调。
- 建议：优先改为 Rust `emit` 状态事件；至少把 `status` 拆到独立子组件/selector，避免整页订阅；轮询间隔随 phase 变化（只有 recording/recognizing/polishing 用短间隔，idle 用 1-2s 或停止）；悬浮窗用 `enabled: document.visibilityState === "visible"` 或窗口事件暂停，并对隐藏期做一次补偿刷新。
- 工作量：M；风险：中（改成事件需要同时改 Rust 与前端；先做分层轮询风险较低）。

### 8. [P2] 多个设置分区首屏读取失败后没有页内重试，控件永久停在禁用态

- 位置：`src/pages/settings/NetworkProxySettings.tsx:18-35`、`:57`；`src/pages/settings/NlpCacheSettings.tsx:25-40`、`:84`、`:93`；`src/pages/settings/CrashReportSettings.tsx:10-14`、`:29-37`；`src/pages/settings/AgentIntegrationSettings.tsx:103-105`、`:131-134`
- 现象：这些页面用本地 state + `.catch(setError)` 处理首屏加载；失败后 `ready`/`current`/`directory` 仍为空，fieldset、输入和按钮保持禁用，错误条只有文字。NetworkProxy 没有 `QueryErrorState`；NLP 缓存没有重试按钮；崩溃报告只有「正在读取崩溃目录…」和错误文字；外部客户端接入的错误 EmptyState 没有 `action`。
- 影响：一次临时 IPC/权限错误就会让用户在当前页面无法继续，只能切走再切回或重启；用户看不到「重试」也不会知道可恢复。
- 建议：统一采用 QueryErrorState 模式或增加 `retry` 函数；加载中显示 skeleton/spinner，不要让表单先以禁用态出现；错误块提供「重新读取」，并在成功后清空错误。
- 工作量：M（四个页面各一组局部状态）；风险：低。

### 9. [P2] 命令面板里的「最近操作」大多点击无反应

- 位置：`src/components/layout/CommandPalette.tsx:48-69`、`src/lib/command-items.ts:51-59`、`src/hooks/useMutations.ts:54`、`:79`、`:102`、`src/pages/HomePage.tsx:173-176`
- 现象：`buildCommandItems` 把没有 `path` 的最近操作标成 `kind: "action"`，`actionId` 设为原始 id；`runAction` 只识别 `network:apply:` 前缀，其他 action 在 `run()` 里先关闭面板然后什么都不做。EC2 开机/关机/重启和 HomePage 的工作模式切换记录都没有 path。
- 影响：用户按 Ctrl+K 看到「EC2 关机 i-xxx」「工作模式 · 切换完成」，点击后面板关闭但没有任何动作或提示，像坏掉的快捷入口。
- 建议：要么为这些记录补 `path`（跳到对应页面/详情）并在面板中明确「查看」而非执行；要么让 `runAction` 对这些 id 弹确认后执行；至少对不可执行的 action 隐藏或显示为 disabled 并说明原因。
- 工作量：S；风险：低。

### 10. [P2] 快捷键帮助列出了无法触发的 `/` 搜索和「关闭聚焦的会话库」

- 位置：`src/hooks/useAppShell.tsx:118-128`、`src/hooks/useKeyboardShortcuts.tsx:108-115`、`src/lib/shortcuts.ts:42`、`:45`、`src/hooks/useKeyboardShortcuts.tsx:28`、`src/pages/HomePage.tsx:191-210`
- 现象：`/` 的处理器聚焦 `home-tool-search`，但全仓库只有 `useAppShell` 这一处引用该 id，HomePage 没有搜索框；`trace-library-close`（Esc）在 `KEYBOARD_SHORTCUTS` 中定义、帮助里也会显示（只过滤了 `escape`），但没有任何 `useAppShortcut('trace-library-close')` 或原生监听。帮助弹窗还写「在应用内任意页面可用」，实际 `/` 仅 Home、资源分享仅视觉/NLP。
- 影响：用户按 / 期待搜索无反应；帮助中的「关闭聚焦的会话库」和两个 Esc 行让人以为有功能；对新手是误导。
- 建议：恢复 Home 搜索框（并加 `data-focus-region` 或合适的可访问名称），或删除 `search` 快捷键与相关描述；删除 `trace-library-close`，或在会话库组件中真正注册并在帮助里按条件显示；帮助文案改成「在当前页面可用的快捷键」。
- 工作量：S；风险：低。

### 11. [P2] MCP 端口非法时保存静默失败，没有 FormMessage

- 位置：`src/pages/settings/McpSettings.tsx:266-289`、`:182-208`、`src/pages/settings/config-forms/schemas.ts:244-254`、`src/components/ui/form-model.ts:18-35`、`:59`
- 现象：端口 FormItem 里只有 Input 和静态「1–65535」提示，没有 `<FormMessage />`；schema 会拒绝 70000/-1 等值，`onSubmitInvalid` 只会把焦点移到第一个非法字段。保存按钮是普通 type=button，不触发浏览器原生校验。
- 影响：用户输入 70000 后点保存，页面看起来什么都没发生（仅焦点跳回端口），没有错误文字或 toast；用户会重复点击或以为保存成功。
- 建议：给端口 FormItem 补 `FormMessage` 并给 Input 加 `aria-invalid`；或在 onChange 直接 clamp 到 1–65535；或保存前统一 `validateForm` 并对失败做一次页内提示。
- 工作量：S；风险：低。

### 12. [P2] 「全部隐藏」一键清空所有工具可见性，没有确认或撤销

- 位置：`src/pages/settings/FeatureToggle.tsx:60-68`、`:85-87`
- 现象：点击「全部隐藏」直接 `emitChange(new Set())`，父层立即 `saveEnabledTools` 并可能把当前工具路由重定向到 Home；没有 AlertDialog、没有 undo toast。
- 影响：误点后侧栏只剩工作台/设置，用户需要记得回到本页点「全部显示」才能恢复；对不熟悉设置的用户像是工具被删除了。
- 建议：二次确认（说明不影响配置文件）或执行后提供 10 秒「撤销」toast；批量切换也可改成先改本地状态、点保存再生效。
- 工作量：S；风险：低。

### 13. [P2] 任务中心取消任务无确认，且多个错误共用一个「重新连接」按钮

- 位置：`src/components/layout/TaskCenter.tsx:92-97`、`:112-144`、`:230-237`、`:303-313`
- 现象：取消按钮直接 `cancelNativeTask(task.id)`，没有确认，也没有 `data-agent-confirm`；资源读取失败、诊断读取失败、订阅失败、取消失败都写进同一个 `error` state，统一渲染成带「重新连接」的错误块。该按钮只递增 `retry` 重新拉诊断/订阅，不会重试取消。
- 影响：误点会终止长时间运行的计算任务且不可恢复；当取消失败时，用户看到「重新连接」会以为可以恢复取消任务，实际只是刷新列表。
- 建议：取消前用 AlertDialog 说明「等待当前步骤结束后生效，已完成进度不可恢复」；把错误按来源拆分（资源/订阅/操作），为每类提供对应重试；取消失败只提示原因并提供「刷新状态」。
- 工作量：S/M；风险：低。

### 14. [P2] 错误态和 toast 直接抛后端原始错误，缺少人话化和详情分离

- 位置：`src/lib/feedback.ts:3-12`、`src/components/layout/QueryErrorState.tsx:13-27`、`src/pages/settings/GeneralSettings.tsx:100-111`、`src/components/layout/TaskCenter.tsx:92-97`、`src/pages/settings/StorageSettings.tsx:143-147`
- 现象：`formatError` 只取 `error.message`；QueryErrorState 把它直接作为描述；设置页大量 `toast.error(..., String(e))`。用户可能看到 Rust 的 `TOML 无效: ...`、`spawn EPERM`、serde 解析文本等。错误块没有「复制错误」或可展开技术详情。
- 影响：面向个人工具箱可以接受技术信息，但当前既没有可操作建议，也没有完整上下文；用户无法判断是权限、网络、配置语法还是临时故障。
- 建议：在 `formatError` 做常见错误映射（权限、网络/代理、配置语法、凭据读取），保留原文到可折叠 `details`；错误块加「复制错误」。至少给 QueryErrorState 增加 `details`/`onRetry` 的一致用法。
- 工作量：M；风险：低。

### 15. [P2] 更新渠道状态读取失败被吞掉，检查更新按钮会永久禁用

- 位置：`src/components/settings/AppUpdateSection.tsx:30-41`、`:81-88`
- 现象：`getUpdateChannelStatus().catch(() => {})` 静默忽略；`channel` 保持 null，`检查更新` 按钮条件 `disabled={!channel?.configured || busy}` 永远为真。页面没有错误提示，也没有重试入口。
- 影响：更新检查功能看起来不可用，用户不知道是「未配置」还是「读取失败」；只能重启或改配置。
- 建议：记录 `channelError` 并在「当前版本」下方显示错误 + 「重新读取」；把「未配置」和「读取失败」分成两种文案。
- 工作量：S；风险：低。

### 16. [P2] 自启动同步失败后配置其实已保存，但表单仍是 dirty，离开时会再次弹未保存确认

- 位置：`src/pages/settings/GeneralSettings.tsx:85-112`
- 现象：先 `updateGeneral.mutateAsync(merged)` 成功后，`syncAutostart.mutateAsync` 失败会 toast「配置已保存，但系统自启动状态未更新」并 `return`，跳过了 `reset(values)`。表单的 baseline 仍是旧值，`formStatus.isDirty` 保持 true。
- 影响：用户以为改动没保存，可能再次保存或离开时被「放弃修改」弹窗拦住；重复操作会再次写配置。
- 建议：配置保存成功后立即 `reset(values)`（或只 reset 配置字段），把自启动失败作为一个独立的、不改变 dirty 的状态提示；提供「重试自启动」按钮。
- 工作量：S；风险：低。

### 17. [P2] Windows 路径写成 `~/.lml-tool/...`，复制后不可用

- 位置：`src/pages/settings/ConfigEditorPanel.tsx:314`、`src/pages/settings/ActivityLogSettings.tsx:37`、`src-tauri/src/unified_config.rs:509-511` 的默认配置注释
- 现象：界面直接拼接 `~/.lml-tool/${feature.file}`，操作日志显示 `~/.lml-tool/logs/operations.log`；Windows 资源管理器/PowerShell 不会把 `~` 当作 `%USERPROFILE%` 展开。
- 影响：用户复制路径到资源管理器或脚本时失败；与 AGENTS 规定的 `%USERPROFILE%\.lml-tool\` 不一致。
- 建议：从后端 `get_config_dir()` 取真实路径，或至少显示 `%USERPROFILE%\.lml-tool\...`；提供「复制路径」和「打开目录」。
- 工作量：S；风险：低。

### 18. [P2] 「Home」与「工作台」混用，标题栏/命令面板/帮助/错误页各说一套

- 位置：`src/lib/routes.ts:101`、`src/pages/HomePage.tsx:194`、`src/components/layout/CommandPalette.tsx:86-93`、`src/hooks/useKeyboardShortcuts.tsx:80-83`、`src/components/layout/RouteErrorPage.tsx:16-19`
- 现象：侧栏和页面标题叫「工作台」，路由标题、命令面板、快捷键描述和路由错误页却用「Home」/「返回 Home」。
- 影响：同一个页面出现两个名字，降低可发现性；也违反项目「界面文案只保留必要信息、避免复述」的一致性要求。
- 建议：统一为「工作台」（或统一英文 Home），同步更新 `ROUTE_TITLES.home`、命令面板、帮助、错误页和快捷键描述。
- 工作量：S；风险：低。

### 19. [P2] StatusBadge 直接把后端英文状态渲染给用户

- 位置：`src/components/layout/StatusBadge.tsx:4-27`、`src/pages/Ec2Page.tsx:308`
- 现象：`normalized` 只做小写/字符清洗，然后原样作为 Badge 文本；例如 `running`、`stopped`、`terminated` 会显示英文小写状态。这是应用壳组件，不只影响 EC2。
- 影响：中文界面中出现生硬后端状态；用户需要理解 AWS 状态词；与设置/工具页中文术语不统一。
- 建议：维护 `running → 运行中`、`stopped → 已停止`、`stopping → 停止中`、`pending → 启动中`、`terminated → 已终止` 的映射，未知值回退「未知」或保留原文到 title；同时保留颜色映射。
- 工作量：S；风险：低。

### 20. [P2] 智能输入法保存按钮因 MMX 认证失败被全局禁用，但按钮旁没有原因

- 位置：`src/pages/VoiceInputPage.tsx:227-238`、`:469-490`
- 现象：当 `settings.enabled === true && !authenticated` 时，保存按钮直接 disabled；认证说明只在「MMX 连接」卡片底部出现，页头保存按钮附近只有「尚未保存」。用户修改了词典/麦克风/应用规则，也会一并无法保存。
- 影响：用户不知道是认证问题，只看到保存按钮点不动；无法保存与「启用」无关的其它设置。
- 建议：在保存按钮旁显示「认证未确认，无法保存启用状态」的可见原因，并提供「刷新认证」；或允许保存非启用字段，只阻止 `enabled` 的开启。
- 工作量：S；风险：低。

### 21. [P2] 外部客户端接入的「移除/注销」一键执行，没有确认，也不说明会改哪个文件

- 位置：`src/pages/settings/AgentIntegrationSettings.tsx:75-97`、`:114-121`、`:145-149`
- 现象：`integrated` 状态下的按钮直接调用 mutation 移除 Skill/MCP；`path` 只在上方代码块中展示。没有 AlertDialog，也没有 `data-agent-confirm`。
- 影响：会修改 Cursor/Claude 等外部客户端配置；误点后用户的其它工具可能立即失去集成。虽然可一键重新集成，但用户未必知道这是外部文件修改。
- 建议：移除前弹确认，明确「将从 <path> 删除本工具的集成条目，不影响其它条目」；成功后 toast 提示重新集成方式。
- 工作量：S；风险：低。

### 22. [P2] TOML 编辑器每次按键都解析配置两次

- 位置：`src/pages/settings/ConfigEditorPanel.tsx:39-49`、`:118-121`、`:371-375`
- 现象：`rawContent` 每次输入变化都会触发 `editorInitialData` 的 `useMemo`；其中先 `editorDataError(rawContent)`（内部 `parseTomlSafe` 一次，env 相关还额外 serialize），随后再 `parseTomlSafe(rawContent)` 第二次。即使当前在 RAW Tab 或 `full` 配置（根本不用表单），也会执行。
- 影响：大配置下每次键入做两次完整 TOML 解析；编辑器输入可能掉帧，尤其是含 env/env-projects 段时。
- 建议：只在切到表单 Tab 时惰性解析；或将解析结果缓存为单个 memo（一次 parse，派生 error 与 data）；RAW 模式不计算 `editorInitialData`。
- 工作量：S；风险：低。

### 23. [P2] 窄窗口下「展开导航」按钮被禁用，但禁用态没有可见原因

- 位置：`src/components/layout/AppSidebar.tsx:331-341`、`src/components/ui/button.tsx:48`、`:54`
- 现象：compact 时 `disabled={compact}`，tooltip 传入「窄窗口使用紧凑导航」；但 Button 在 `props.disabled` 时直接返回 button，不渲染 Tooltip。侧栏折叠态下按钮只显示图标（无文字）。
- 影响：鼠标用户悬停没有任何解释，只看到一个灰掉的按钮；只有读屏用户能从 aria-label 知道原因。
- 建议：禁用时保留可见的 `title` 或改用普通 span + HelpTooltip；或不禁用，点击时提示「当前窗口过窄，使用紧凑导航」。
- 工作量：S；风险：低。

### 24. [P2] 存储分析、NLP 缓存迁移、诊断包导出都是长任务，但没有进度或取消入口

- 位置：`src/pages/settings/StorageSettings.tsx:114-151`、`src/pages/settings/NlpCacheSettings.tsx:41-56`、`:156-169`、`src/pages/settings/HealthCheckSettings.tsx:42-67`
- 现象：StorageSettings 首次挂载 `getStorageReport()` 扫描整个数据目录，刷新/迁移/清理也只有一个 `busy` 文案；NLP 缓存迁移同时禁用输入，没有取消；HealthCheck 虽然 `begin()` 了 latest task，但没有把 `cancel` 暴露成按钮。用户在大目录或慢盘上只能等待，不能停止。
- 影响：扫描/迁移期间界面看起来卡住；用户若误操作或需要退出，只能关窗/重启；迁移不可取消时尤其焦虑。
- 建议：给长任务统一的进度/取消 UI（优先复用 `useLatestTask` 的 `cancel`）；为后端扫描/迁移增加可取消 token 或分段进度；至少显示已扫描路径/文件数，并允许取消后保留旧状态。
- 工作量：M/L（取决于 Rust 后端是否已有取消能力）；风险：中（取消必须保证不留下半迁移状态）。

## 四、无法从代码确认的部分

1. **运行时视觉与交互未实测**：按要求未运行 npm/cargo、未启动 Tauri 应用。所有结论基于源码，顶部进度条闪烁、隐藏悬浮窗的实际 `document.visibilityState`、`NProgress` 的可见效果都需要运行确认。
2. **ConfirmProvider 的队列双 pop 风险**：`AlertDialogCancel` 同时有 `onClick={() => pop(false)}` 和 `onOpenChange={(o) => !o && pop(false)}`（`src/components/layout/ConfirmProvider.tsx:74-95`），如果 UI SDK 的 Cancel 同时触发两条路径，而队列里又排了第二个确认框，第二条会被误取消。代码显示存在两条关闭路径，但需要运行时/单测确认 SDK 行为。
3. **隐藏的 WebView2 是否自动暂停 React Query 轮询**：`VoiceOverlayPage` 设了 150ms `refetchInterval`，窗口在 `src-tauri/src/voice_input/overlay.rs:3-20` 创建时 `visible(false)`；React Query 默认 `refetchIntervalInBackground: false`。若 WebView2 把隐藏窗口报告为 `document.hidden`，轮询可能自动暂停；若不报告，则确实常驻。建议按「需要实测」处理，修复时仍以可见性/事件为准。
4. **Tauri 窗口关闭时的 `beforeunload` 行为**：VoiceInputPage 等若补 `useUnsavedChanges`，是否覆盖点标题栏关闭按钮取决于 Tauri 的关闭钩子；本次未验证 `onCloseRequested` 与 `useBeforeUnload` 的联动。
5. **备份「覆盖」实际清空范围**：由 Rust `root_keys_for_sections`/`ConfigBackupImportMode::Replace` 推断，未执行导入；建议在修复确认弹窗时同时用 Rust 单测锁定哪些段会被清空。
6. **备份导入后的 Query 缓存**：`src-tauri/src/native_changes.rs:13-20` 会监听 `config.toml`，`useNativeSystemChanges` 收到 `configuration` 后调用 `invalidateConfigFeature(queries, "full")` 全量失效，因此不把「导入后只失效部分键」列为缺陷；只有 native watcher 订阅失败（AppLayout 会显示提示）或事件尚未送达的窗口内才有短暂旧数据，属低概率残留。

## 五、建议优先修的前 5 项

1. **ErrorBoundary 按路由重置**（第 1 条）：一次渲染错误不应锁死整个主内容区，收益最大、改动最小。
2. **智能输入法未保存离开确认 + 保存条固定**（第 2 条）：最容易丢用户真实编辑内容的一处。
3. **工作台配置模式弹窗的脏状态保护**（第 3 条）：关闭 X/Esc 静默丢弃配置，属于明确的数据丢失路径。
4. **备份导入 replace 的二次确认与备份路径常驻显示**（第 4 条）：破坏性最强、恢复入口最弱。
5. **设置页首屏失败重试**（第 8 条）：NetworkProxy、NLP 缓存、崩溃目录、外部客户端接入四个入口都能因一次临时错误而停在禁用态，统一加重试的收益面最大。

次优先建议先做「备份导入成功后的完成态」（第 5 条）、「命令面板最近操作无响应」（第 9 条）和「MCP 端口静默失败」（第 11 条），都是 S 级改动、用户可明显感知。
