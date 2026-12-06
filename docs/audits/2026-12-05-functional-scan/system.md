# 系统类功能页面可用性审计（代理 / 网卡 / 环境变量 / 端口 / SSH 配置）

- 审计日期：2026-12-05
- 审计角色：只读功能体检（未修改 `src/`、`src-tauri/`、`tests/`；未运行构建、npm 或 cargo 命令）
- 判定口径：只收录“改动后用户能感知更好”的问题；同一根因合并成一条；风格洁癖、纯重构、需要设计稿的改动不进清单。
- 排除范围：NLP 工具箱、视觉工具箱及其 `src/lib/*` 算法模块（未审计）。

## 一、范围与文件清单

| 文件 | 行数 | 角色 |
| --- | --- | --- |
| `src/pages/net/ProxyPage.tsx` | 465 | 系统代理主页面（`embedded` 时挂在 ToolConfigLayout 下） |
| `src/pages/net/NetworkPage.tsx` | 316 | 网卡配置 / 诊断 / 方案管理三个 Tab |
| `src/pages/net/NetLayout.tsx` | 5 | 仅 `<Outlet />` |
| `src/pages/net/shared.tsx` | 145 | `ProxyStatusCard`、`AdminBadge`、profile 摘要 |
| `src/components/proxy/BypassRulesDialog.tsx` | 122 | 排除规则只读弹窗 + 触发器 |
| `src/components/proxy/BypassProfileEditor.tsx` | 153 | 排除 Profile 配置表单（设置页复用） |
| `src/components/proxy/ProxyServerFields.tsx` | 72 | 代理地址配置表单（设置页复用） |
| `src/components/network/NetworkDiagnosticsPanel.tsx` | 339 | 本机网络状态读取 + 目标探测 |
| `src/pages/EnvPage.tsx` | 486 | 用户环境变量 / 项目会话 / 环境场景 / 配置管理 |
| `src/components/env/ProjectSessionPanel.tsx` | 252 | 项目会话预设与启动 |
| `src/components/env/EnvironmentScenesPanel.tsx` | 543 | 环境场景编辑、预览、应用、删除 |
| `src/pages/PortsPage.tsx` | 613 | 端口监听列表、查询、结束进程 |
| `src/components/ports/PortMonitorPanel.tsx` | 128 | 端口变化监测 |
| `src/pages/SshConfigPage.tsx` | 565 | SSH 配置表单 / 原文双向编辑、保存预览、冲突处理 |
| `src/components/ssh-config/HostList.tsx` | 123 | 主机列表与搜索 |
| `src/components/ssh-config/HostForm.tsx` | 297 | 单主机表单 |
| `src/components/ssh-config/AddHostDialog.tsx` | 162 | 新建主机弹窗 |
| `src/components/ssh-config/SavePreviewDialog.tsx` | 137 | 保存 diff 预览与冲突处理 |
| `src/components/ssh-config/SourceEditor.tsx` | 32 | CodeMirror 原文编辑器 |

同时核对：`src/lib/ssh-config/{parse,edit,validate,model,diff}.ts`、`src/lib/{feedback,query-client,config-events,workbench-keyboard,command-items,environment-scenes,project-sessions}.ts`、`src/hooks/{useQueries,useMutations,useSshConfigQueries,usePortsQueries,useUnsavedChanges,useNativeSystemChanges}.ts`、`src/components/ui/tabs.tsx`、`src/components/layout/{PageShell,ToolPageHead,EmptyState,QueryErrorState,PageSkeletons,ConfirmProvider,ToolConfigLayout,PageTransition}.tsx`，以及 `src-tauri/src/{proxy/windows.rs,ports/kill.rs,env/*,project_session.rs,environment_scenes.rs,native_changes.rs,ssh_config.rs}` 与对应 `commands/`。

## 二、结论摘要

- 共 14 条：**P0 0 条、P1 2 条、P2 12 条**。整体实现质量偏高：页面普遍使用 `PageShell` + `ToolPageHead`、`DataGrid`/`DataTableCard`、`EmptyState`/`QueryErrorState`、项目 Fluent 图标；本范围内没有新增 Radix/shadcn，也没有第二套图标库；SSH 选择配置文件属于原生路径授权，不是文件导入，不应套 `FileDropzone`。
- 后端写入是本范围最扎实的部分：代理写入有“写入后回读 + 失败回滚”（`src-tauri/src/proxy/windows.rs:183-214`），环境变量应用有事务快照与逆序恢复（`src-tauri/src/env/transaction.rs:10-59`），结束进程有 60 秒一次性确认令牌、PID 身份与监听集合复核（`src-tauri/src/ports/kill.rs:22-95`）。因此主要短板不在数据安全，而在**编辑态生命周期**与**应用前的信息呈现**。
- 最有价值的三项：`SYS-02`（表单显示与原文不一致，可能写出用户没看到的差异）、`SYS-01`（未保存编辑静默消失）、`SYS-04`（用户环境变量 Profile 一键落盘但看不到完整目标值）。
- 明确说“无明显问题”的部分：`NetworkDiagnosticsPanel`（错误分段、采样时间、输入已变更提示都到位）、`PortMonitorPanel`（基线语义、丢弃计数、状态播报清楚）、`AddHostDialog` 与 `SavePreviewDialog`（校验、冲突分支、备份路径都可见）、`ProxyStatusCard`。

## 三、逐条问题

### SYS-01 切换 Tab / 切换选中项时，未保存的编辑被静默丢弃

- 严重度：**P1**
- 位置：`src/pages/net/ProxyPage.tsx:34-37,63-70,206-222`；`src/pages/EnvPage.tsx:448-483`；`src/components/env/ProjectSessionPanel.tsx:63-75,121-133`；`src/components/env/EnvironmentScenesPanel.tsx:237-262`；`src/components/ui/tabs.tsx:112-122`；`src/pages/PortsPage.tsx:224-248,597-609`；对照 `src/pages/SshConfigPage.tsx:100`
- 现象：`TabsContent` 默认不保留未选面板（`keepMounted={forceMount}`，未传 `forceMount` 时离开即卸载，见 `src/components/ui/tabs.tsx:112-115`）。由此：
  1. 代理页勾选或改 PAC 地址后切到“代理与排除规则”（`src/components/layout/ToolConfigLayout.tsx:29-42` 走路由跳转），再回来表单回到磁盘实际值；页面上没有“未保存”标记，也没有任何提示（`ProxyPage.tsx` 全文无 `useUnsavedChanges`、无未保存 Badge）。
  2. 环境变量页在“项目会话”“环境场景”里填入内容后切 Tab，面板卸载，草稿全部丢失（`EnvPage.tsx:471-476`）；切回时会重新拉取，表单归零。
  3. 即便不切 Tab，在项目会话/场景里点另一个已保存项也会直接替换草稿：`ProjectSessionPanel.tsx:63-75`、`EnvironmentScenesPanel.tsx:237-251` 都没有 dirty 判断。
  4. 端口页的筛选、页码、`autoRefresh`、查询结果也随 Tab 切换重置（`PortsPage.tsx:224-248`）。
- 影响：用户重打一遍 PAC 地址、会话参数或场景配置；且丢失前没有任何提示，属于“以为还在”的隐性数据丢失。与 SSH 页已有的全局守卫机制不一致：`useUnsavedChanges(dirty)` 会通过 `useBlocker` 拦截 pathname/search 变化（`src/components/settings/UnsavedChangesProvider.tsx:19-35`）。
- 建议改法：① 环境变量页的两个本地 Tab 面板给 `TabsContent` 加 `forceMount`（面板内没有后台定时器，保留挂载成本低，还能省掉每次进入重新拉 5 个接口的开销）；② 代理页对 `edited.manual || edited.script` 调 `useUnsavedChanges(dirty)`，并在应用栏加“未保存”Badge；③ 项目会话/场景的选中项切换前用 `useModals().showConfirm` 或把草稿状态提升到面板外层；④ 端口页不要把 `autoRefresh` 放进可卸载面板（提到 `PortsPage` 层或用 URL 保存），筛选可接受重置但应保留 autoRefresh。
- 工作量：M
- 风险：`forceMount` 会让隐藏面板继续存在，若未来往里加轮询要复查；`useBlocker` 在“只切 Tab”的场景弹窗会略显重，需产品确认文案（可改成仅在离开工具页时提示，Tab 内用保留挂载解决）。

### SYS-02 SSH 表单在原文编辑后仍显示旧值，保存会写出用户没看到的差异

- 严重度：**P1**
- 位置：`src/pages/SshConfigPage.tsx:505-513`；`src/components/ssh-config/HostForm.tsx:71-79,97-110`；`src/lib/ssh-config/parse.ts:58`
- 现象：`SshHostForm` 用本地 `draft` 作为输入值，只在 `host.id` 变化时重置；而 `host.id` 是 `host-` 加起始行号（`parse.ts:58`）。复现：选中某主机 → 切“原文”改它的 `HostName`/`Port`/`User`（行数不变，id 不变）→ 切回“表单”，输入框仍是旧值；此时在别的字段上输入，提交的是新文本 + 旧字段的组合，界面与磁盘内容不一致。多个 IdentityFile 时，`identityIndex` 也可能指向另一条指令。
- 影响：配置修改被“看不见的旧值”掩盖，用户按界面判断保存结果，可能把刚在原文改好的端口/用户写回错值；属于会让人不信任编辑器的缺陷。
- 建议改法：以 `host` 作为单一数据源，取消重复 draft；若必须保留本地输入态，则在 `host` 的“指令签名”（patterns + 每条 directive 的 line/value）变化时同步 `setDraft(readDraft(host))`，并保留“值未变则不覆盖”的判断避免打断输入法组合。替代方案：`key` 用 `host.id + 指令签名`，但每次击键都会重挂载导致焦点丢失，不推荐。
- 工作量：S（单一数据源）/ M（签名同步）
- 风险：直接受控会在 `sanitizeValue` 去空格时造成输入尾随空格被吞，需要保留“正在输入”的临时值；`hasContinuation` 主机本来就禁用表单。

### SYS-03 网卡方案卡按钮写“应用”，实际只是打开预览

- 严重度：**P2**
- 位置：`src/components/layout/ActionProfileCard.tsx:24,48-56`；`src/pages/net/NetworkPage.tsx:57-78,218-236`
- 现象：`ActionProfileCard` 默认 `actionLabel="应用"`，NetworkPage 未覆盖；点击后只调用 `previewNetworkProfile` 并打开确认弹窗，真正写入要再点“确认应用”。命令面板里的同一操作却叫“预览网络配置：X”（`src/lib/command-items.ts:61-68`）。
- 影响：用户以为已经应用，尤其在切换走或关闭弹窗后不会意识到未生效；同一功能两个名字，降低可预期性。
- 建议改法：`actionLabel` 改为“预览并应用”（或“应用到网卡…”），卡片说明里保留“确认后请求管理员权限”；命令面板文案保持一致。
- 工作量：S
- 风险：无功能风险，只需同步文案。

### SYS-04 环境变量 Profile 一点即写用户注册表，但看不到完整目标值、也没有确认/撤销

- 严重度：**P2**
- 位置：`src/pages/EnvPage.tsx:189-236,342-365`；`src-tauri/src/env/load.rs:84-100`；`src-tauri/src/env/platform.rs:106-123`；`src-tauri/src/env/custom.rs:9-28`
- 现象：Profile 卡片整卡可点，点击直接 `applyEnvProfile` 写入 `HKCU\Environment` 并广播变更（后端有事务回滚，UI 无确认、无撤销）。卡片只显示后端生成的 `summary`，而该 summary 只取该 manager 的**第一个非空变量**并截断到 45 字符（`custom.rs:14-26`）。例如 pip 的 profile 同时写 `PIP_INDEX_URL` 与 `PIP_TRUSTED_HOST`，界面上只看到一个值；点击前无法核对会被覆盖的变量。
- 影响：误点或选错 profile 会改掉多个持久环境变量；用户无法在点击前确认目标值，事后也只能再应用另一个 profile 恢复（若原值是手工设置的，没有“回到应用前”的入口）。
- 建议改法：① 应用前把该 manager 的每个变量按“当前值 → 目标值”列出（可直接复用 `states` 里的 `env_vars`，并沿用后端脱敏），至少放进确认弹窗；② 卡片展开显示全部变量；③ 成功后 toast 里给一个“撤销到应用前”的动作（用快照恢复），或把当前未匹配状态记为可回退点。
- 工作量：M
- 风险：值可能敏感，必须继续走后端脱敏（`platform.rs:184-199`），不要在纯前端拼接原始值；快照恢复要复用事务层，不能自写注册表写入。

### SYS-05 代理页应用前没有变更摘要、没有未保存提示；外部状态一变就把正在编辑的内容重置

- 严重度：**P2**
- 位置：`src/pages/net/ProxyPage.tsx:63-70,206-222,391-461`；`src-tauri/src/native_changes.rs:398-406`；`src/hooks/useNativeSystemChanges.ts:16-19`
- 现象：应用前唯一能看到差异的是折叠的“查看应用前后对照”，应用按钮旁只有“应用中…”状态；页面没有“未保存”标识。另一个问题：应用把实际代理状态同步回表单（`actualKey` 变化即 `setEdited({manual:false,script:false})` 并覆盖三项值），而应用注册了 `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的变更监听（`native_changes.rs:398-405`），native 事件会 invalidate `["net"]`（`useNativeSystemChanges.ts:16-19`），于是**外部程序（如 Clash）改系统代理时，用户正在输入的 PAC 地址/排除选择会被静默重置**。
- 影响：一是用户不清楚点了应用会发生什么；二是正在编辑的内容被外部事件清掉，且没有提示。
- 建议改法：① 用已算好的 `actual/desired` 数据在应用按钮旁生成一行摘要（“将开启 127.0.0.1:7890；排除 2 组”），不必新增弹窗；② 当 `edited.manual || edited.script` 为真时不要自动覆盖表单，改为显示“系统代理已被外部修改”条，提供“载入新状态（丢弃编辑）”和“继续编辑”两个动作；③ 补“未保存”Badge。
- 工作量：S（摘要 + dirty 判断）/ M（冲突条）
- 风险：外部变更与自身写入共用同一监听，需在自身写入后的 refetch 期间暂时忽略重置，否则会把“应用成功”误报成冲突。

### SYS-06 环境场景面板：没有首屏加载态、加载中误显示“尚未保存场景”、列表没有选中态

- 严重度：**P2**
- 位置：`src/components/env/EnvironmentScenesPanel.tsx:92-113,114-143,240,241-262,266`
- 现象：进入面板后先并行拉 5 个接口，`ready` 为 false 时整个表单 `fieldset disabled` 且 `opacity-60`（第 266 行），但页面上没有任何加载提示；左侧列表在数据回来前就渲染“尚未保存场景”（第 240 行），即使实际有场景。另外左侧已保存场景没有选中高亮/`aria-current`，点选后只能从右侧“场景名称”猜当前编辑的是哪一个。
- 影响：慢磁盘或首次进入时像“功能坏了”；加载中误报空态会让人以为配置丢了；不知道正在编辑哪条场景，容易覆盖错对象。
- 建议改法：`!ready` 时显示 `Skeleton`（列表 2-3 行 + 表单块），空态文案只在 `ready` 后显示；列表项比较 `scene.id === draft.id` 加选中样式与 `aria-current="true"`（`draft.id` 已存在）。
- 工作量：S
- 风险：无；注意 `mode` 弹窗分支（第 212 行）不要重复加载态。

### SYS-07 端口列表把“结束进程”禁用后不说明原因，受保护进程仍然可点、点完才报错

- 严重度：**P2**
- 位置：`src/pages/PortsPage.tsx:532-543`（`disabled={row.pid < 100 ...}`）；`src-tauri/src/ports/kill.rs:22-50`
- 现象：`pid < 100` 时按钮直接灰掉，没有 title、HelpTooltip 或 inline 说明；而后端实际保护的更多（当前进程、critical 进程、`system`/`lsass.exe`/`svchost.exe` 等名单，`kill.rs:29-47`），这些行按钮仍可点，点完才通过 toast 收到“拒绝结束系统关键进程或当前应用进程”。
- 影响：灰色按钮让用户不知道是“系统进程不让杀”还是“界面卡了”；可点的受保护进程要经历一次预览请求才知道结果。
- 建议改法：给禁用按钮加 `title`/相邻说明（如“系统进程（PID < 100）受保护”）；对后端拒绝的原因改为在预览请求失败时就地显示到该行（或预览 DTO 返回 protected 原因并展示在弹窗里），不要只发 toast。
- 工作量：S
- 风险：前端不要自行复刻后端的进程名单，避免与 `kill.rs` 漂移；前端只解释 `pid < 100` 这类它能确证的条件。

### SYS-08 命令面板跳到网卡页后没有引导，“待预览”徽章还会一直残留

- 严重度：**P2**
- 位置：`src/components/layout/CommandPalette.tsx:50-54`；`src/lib/command-items.ts:61-68`；`src/pages/net/NetworkPage.tsx:37-38,57-63,223-232`
- 现象：命令面板执行 `network:apply:<id>` 只是跳到 `/net/interface?profile=<id>`（`CommandPalette.tsx:53`）；落地页唯一的提示是目标卡片上的小 `Badge`“待预览”，既不自动滚动/高亮目标卡片，也不提示“先选网卡再应用”。若用户直接点卡片而没选网卡，只得到 toast“请先在上方选择要应用该 profile 的网卡”。应用成功后 `?profile=` 仍留在 URL，卡片继续显示“待预览”，与“已应用”矛盾。
- 影响：从命令面板进来的用户要多花几步找目标；残留徽章会误导后续状态。
- 建议改法：检测到 `?profile=` 时：① 顶部显示一条提示条（目标 profile 名称 + “请选择目标网卡后预览”）；② 目标卡片加高亮并 `scrollIntoView`；③ 若只有一个网卡则自动选中，否则聚焦网卡 Select；④ 预览成功或应用成功后用 `setSearchParams` 移除 `profile`。
- 工作量：S/M
- 风险：自动选网卡只在“唯一网卡”时做，避免替用户选错；滚动需处理 `prefers-reduced-motion`。

### SYS-09 SSH 配置页没有 Ctrl+S/Ctrl+O，问题清单也不能定位到行

- 严重度：**P2**
- 位置：`src/pages/SshConfigPage.tsx:424-427,432-445,151-156`；`src/lib/workbench-keyboard.ts:45-56`；对照 `src/pages/settings/ConfigEditorPanel.tsx:436`、`src/pages/nlp/TextDiffPage.tsx:304`
- 现象：全局快捷键只点击 `#main-content` 内带 `data-workbench-command="save"/"open"` 的唯一按钮（`workbench-keyboard.ts:45-56`），SSH 页的保存/选择文件按钮没有该属性，因此 Ctrl+S、Ctrl+O 在本页无效；而同类编辑页（配置编辑器、文本对比）都标了。另一个问题：`issues` 自带 `line`（`validate.ts:17-79`），但顶部 Alert 只渲染消息文本，用户看到“第 128 行 Port 不是 1–65535”也没法一键跳过去。
- 影响：编辑 SSH 配置时最自然的保存快捷键失效；长文件里按行号手工找问题很费劲。
- 建议改法：保存按钮加 `data-workbench-command="save"`、选择文件加 `data-workbench-command="open"`；问题列表改成按钮：点击后选中对应 Host 并切“原文”，把该行滚动到可见（可在 `SshSourceEditor` 暴露 `scrollToLine`，或先切 Tab 再聚焦编辑器）。
- 工作量：S（快捷键）/ M（定位）
- 风险：CodeMirror 内 Ctrl+S 是否被拦截需实测；全局监听会跳过弹窗打开时的按键，保存预览弹窗内不会误触。

### SYS-10 项目会话只能新增/覆盖，不能删除；目录与 .exe 只能手输绝对路径

- 严重度：**P2**
- 位置：`src/components/env/ProjectSessionPanel.tsx:28-38,121-133,146-163`；`src-tauri/src/commands/project_session.rs:1-16`；`src-tauri/src/lib.rs:226-229`
- 现象：后端只注册了 `list/save/preview/start` 四个命令，没有删除命令；前端也没有删除入口，已保存会话会一直堆积（保存上限 100，`project_session.rs:204-206`），错建的会话无法清理。目录和程序路径是普通 `Input`，只能手输；而 SSH 页已经用 `@tauri-apps/plugin-dialog` 的 `open` 做原生路径选择（`SshConfigPage.tsx:151-156`）可复用。另外名称/绝对路径/.exe 的规则只在保存时由 Rust 校验，表单没有前置提示（错误以 `String(e)` 原样显示）。
- 影响：误建会话无法删除；手输路径易错，且错误要等一次保存往返才出现。
- 建议改法：新增 `delete_project_session(id)` 命令与列表项删除按钮（带确认，并说明只删配置不影响已启动进程）；目录用 `open({directory:true})`、程序用 `open({filters:[{name:"程序",extensions:["exe"]}]})` 选择；保存前做轻量前置校验（名称非空、路径为绝对路径、`.exe` 结尾）。
- 工作量：M/L
- 风险：新增命令要同步 `lib.rs` 注册与 `tauri-commands` 封装；删除按钮需要确认文案，避免误删预设。

### SYS-11 多处直接 `String(error)`，用户会看到 `Error: ...` 前缀

- 严重度：**P2**
- 位置：`src/pages/PortsPage.tsx:236`；`src/pages/net/NetworkPage.tsx:71,95`；`src/hooks/useQueries.ts:164-167`（详情错误经 `NetworkPage.tsx:157-160` 显示）；`src/pages/EnvPage.tsx:338`；`src/components/env/ProjectSessionPanel.tsx:47,103`
- 现象：项目已有 `formatError`（`src/lib/feedback.ts:4-7`）返回 `error.message`，但这些位置用 `String(err)`，`Error` 实例会渲染成“Error: 请填写会话名称（最多 200 字节）”这类前缀文案。
- 影响：错误信息带实现细节前缀，和页面其他错误文案不一致，观感像未处理异常。
- 建议改法：统一换成 `formatError(err)`（或 `notifyOperationError` 已封装的路径），`useNetworkBundleQuery` 里也改。
- 工作量：S
- 风险：无。

### SYS-12 代理页以 embedded 加载时，骨架重复了页头和标签栏

- 严重度：**P2**
- 位置：`src/pages/net/ProxyPage.tsx:180-182`；`src/components/layout/PageSkeletons.tsx:101-113`；`src/main.tsx:109-111`；`src/components/layout/ToolConfigLayout.tsx:20-42`
- 现象：`embedded` 模式由 `ToolConfigLayout` 提供 `PageShell`、`ToolPageHead` 和 Tabs；但 `ProxyPage` 的 loading 分支无条件返回 `TabsPageSkeleton`，其中包含 `ToolPageHeadSkeleton` 和一条假 Tab 条（`PageSkeletons.tsx:101-113`），于是真实页头/标签下面又出现一份占位页头和占位标签。
- 影响：加载瞬间页面出现两层标题/标签的错位，像布局抖动；时间很短但确实可见。
- 建议改法：loading 分支按 `embedded` 选择骨架：embedded 时用 `CardsPageSkeleton`/`ProfileCardsSkeleton`（无页头、无 Tab），或给 `TabsPageSkeleton` 加 `withHead` 参数。
- 工作量：S
- 风险：无。

### SYS-13 两处表单无障碍细节：摘要的 `aria-label` 吞掉计数、场景下拉的 Label 未关联

- 严重度：**P2（低）**
- 位置：`src/pages/net/ProxyPage.tsx:276-294`；`src/components/env/EnvironmentScenesPanel.tsx:46-73`
- 现象：排除规则 `<summary aria-label="选择排除规则">` 会覆盖可见文本“排除规则 / 已选 N 组”，读屏只听到“选择排除规则”；`Choice` 的 `<Label>` 没有 `htmlFor`，`SelectTrigger` 没有 `id`（只有 `aria-label`），点击标签不会聚焦下拉，读屏也拿不到标签关联。
- 影响：键盘/读屏用户在代理页听不到已选数量；场景表单点击标签无反应。
- 建议改法：`aria-label` 改为包含计数的动态文案（或去掉 aria-label，用可见文本 + `aria-describedby`）；`Choice` 用 `useId` 生成 id 并同时给 `Label htmlFor` 与 `SelectTrigger id`。
- 工作量：S
- 风险：无。

### SYS-14 端口监测：运行中采样间隔被禁用但不解释；“清空记录”无确认（低优先）

- 严重度：**P2（低）**
- 位置：`src/components/ports/PortMonitorPanel.tsx:33-48`
- 现象：`state.running` 时采样间隔下拉直接禁用，界面没有说明“需先暂停”；“清空记录”按钮无二次确认（只影响本页会话记录，危害低）。
- 影响：用户想改间隔时以为控件坏了；误点清空会丢当前变化记录。
- 建议改法：禁用时加 `title`/相邻小字“暂停后可修改”；清空记录按钮加轻量确认或在清空后提供撤销提示。
- 工作量：S
- 风险：无。

## 四、各页面整体质量判断（避免凑数）

- **`NetworkDiagnosticsPanel`：无明显问题。** 错误按 section 分区、采样时间与“不能单独证明可用”的限制、输入改变后保留上次结果并标注都有；唯一可挑的是首次进入不自动读取（这是刻意的只读设计，有明确按钮）。
- **`PortMonitorPanel`：除 SYS-14 外无明显问题。** 基线、暂停重建、200 条上限与丢弃计数、身份未知不误判归属变化都写清楚了。
- **`AddHostDialog` / `SavePreviewDialog` / `SshSourceEditor`：无明显问题。** 校验即时、冲突分支清晰、备份目录与“覆盖保存”后果都有说明。
- **`NetLayout`** 仅转发 `<Outlet />`，无问题。
- **`PortsPage` 的结束进程链路**：预览 → 令牌 → 身份复核 → 失败后关闭弹窗（注释说明令牌一次性）处理正确，不在清单中。

## 五、无法从代码确认的部分

1. 未运行应用：Tab 卸载导致的草稿丢失是读 `TabsContent` 默认 `keepMounted` 语义（`src/components/ui/tabs.tsx:112-115` 加 `node_modules/@ui-sdk/core` 的 panel `present` 逻辑）得出的结论，未做运行时复现；`forceMount` 后的渲染开销未实测。
2. 未实测 `HostList` 原始 `<button>` 在 WebView2 下的默认焦点环是否可见（未加项目 `focus-windows`，`src/components/ssh-config/HostList.tsx:88-117`），因此只作为一致性观察，未计入清单。
3. 未读完整的提权/UAC 流程代码：网卡应用被拒绝或取消提权时的提示是否足够友好，无法确认。
4. `native_watch` 对“代理注册表变更”的事件频率与自身写入的竞态未实测（SYS-05 的冲突条实现前需要真机验证）。
5. 项目会话没有删除命令，无法判断是产品刻意不做还是遗漏；若是刻意，需要在界面上说明保存上限与清理方式。
6. 1 MB 的 SSH 配置上限（`src-tauri/src/ssh_config.rs:14`）在真实使用中是否常见，无法从代码判断。

## 六、建议优先修的前 5 项

| 顺序 | 编号 | 理由 | 工作量 |
| --- | --- | --- | --- |
| 1 | SYS-02 | 界面显示与真实文本不一致，属于会写错配置的正确性问题 | S/M |
| 2 | SYS-01 | 未保存编辑静默丢失，跨 3 个页面，修复后可复用现有全局守卫 | M |
| 3 | SYS-04 | 一键写用户环境变量却看不到完整目标值，影响面比 UI 文案大 | M |
| 4 | SYS-06 | 加载态/空态/选中态一起修，成本低、首屏观感提升明显 | S |
| 5 | SYS-07 | 灰色按钮与受保护进程的反馈缺失，纯前端即可改善 | S |

补充：SYS-03、SYS-08、SYS-12 都是 S 级文案/骨架改动，建议随同批次顺手修；SYS-09 的 Ctrl+S 只改一个属性，性价比最高。

