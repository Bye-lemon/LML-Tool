# 工具类功能体检报告（只读审计）

- 日期：2026-12-05
- 审计员：audit-tools（子代理）；归属树：tree-bd5ee1171de27cb1「功能体检与易用性打磨（除 NLP/视觉）」
- 仓库：`D:\PlayGround\lml-tool`
- 口径：只读。未修改 `src/`、`src-tauri/`、`tests/` 任何文件，未运行 npm / cargo / 构建 / 测试；唯一写入是本报告。
- 依据：根 `AGENTS.md` 的界面文案、FileDropzone、图标、危险操作、DataGrid、加载/错误/空态约定，以及 `src/components/layout/` 既有 EmptyState / QueryErrorState / PageSkeletons / ToolPageHead / PageShell。
- 证据形式：全部为源码静态阅读（file:line）。未实机运行，凡涉及观感、DPI、原生对话框实际形态的结论都在第 5 节标注。

## 1. 范围与文件清单

| 范围 | 本次实际阅读的文件 | 行数 | 说明 |
| --- | --- | --- | --- |
| 网页导航 | `src/pages/NavPage.tsx` | 462 | 本地导航、在线镜像、TOC、同步；另读 `VirtualScrollList`、`useToolTab`、`useNativeWatch`、`useQueries/useMutations` |
| PDF 查看器 | `src/pages/PdfViewerPage.tsx`、`src/components/pdf/PdfAnnotationList.tsx` | 679 / 92 | 另读 `src/lib/pdfjs.ts`、`src/lib/pdf-api.ts`、`src-tauri/src/commands/nav.rs`（PDF 读取）、`WorkbenchKeyboard` |
| Base64 编解码 | `src/pages/FileBase64Page.tsx` | 697 | 另读 `Base64TextPanel`（页面内引用）、`FileDropzone`、`base64.ts`、`base64-codec.ts`、`file_base64.rs` |
| 文档体检 | `src/pages/DocLintPage.tsx` + `src/lib/office-lint/{engine,presets,report,types}.ts` | 1158 + 244/228/88/64 | rules 四个文件共约 94 条规则，只做了结构与接口核对（见第 5 节） |
| 代码量统计 | `src/pages/CodeStatsPage.tsx`、`src/components/code-stats/*`（3 个 tsx/ts + css）、`src/lib/code-stats.ts` | 370 + 234/299/88/156 | 另读 `types/code-stats.ts`、`commands/code_stats.rs`、`code_stats.rs` 关键段 |
| GPT-Image 生图 | `src/pages/ImageGenPage.tsx` + `src/components/image-gen/*`（13 个文件） | 887 + 约 60 KB | 另读 `lib/image-gen-queue.ts`、`image-gen-queue-reader.ts`、`hooks/useVisualWorkbench.ts`、`lib/visual/workspace.ts`、`image-gen-queue.rs` 关键段 |
| 共享件核对 | `EmptyState`、`QueryErrorState`、`PageSkeletons`、`ToolPageHead`、`PageShell`、`FileDropzone`、`Button`、`Progress`、`Tabs`、`useToolTab`、`useNavigationButtonFocus` | — | 判断页面该用而未用、或自造第二套 |

不在本次范围：NLP 工具箱、视觉工具箱与各图像实验室、字体实验室、`src/lib/visual/*` 其余模块。仅当共享件（FileDropzone、Button、Tabs）被范围内页面使用时才顺带核对。

## 2. 结论摘要

- 共记录 **24 条**：**P0 = 0，P1 = 4，P2 = 20**。没有发现会导致数据损坏或崩溃的 P0；4 条 P1 都是高频路径受阻或明显的数据丢失风险。
- 最严重的单页是 **GPT-Image 生图**：工作台的结果链路是断的（结果永远进不了工作台），提交后只能去历史里手动打开预览；连带工作台删除、修改结果回看、生成结果共享都不可达。
- 第二严重的是 **文档体检**：每次勾选一条规则都会中断并重跑整份文件检查、清空上次报告；工具栏「移除文件」是纯图标按钮，无确认地丢弃报告和唯一一份内存中的修复副本。
- **PDF 查看器**的边界处理（加载任务 revision、任务销毁、索引上限）做得较扎实，但缺页码跳转/键盘翻页，长文档只能逐页点；打开新文件失败会先丢掉当前文档。
- **Base64 编解码**功能完整，主要问题是解码区自建了第二套拖拽导入（绕过 FileDropzone 的校验）和大输入无上限地全量 IPC。
- **代码量统计**是本轮质量最高的页面：取消、进度、错误、警告、空结果、导出、分批读取都有处理，没有发现需要优先修的缺陷；只建议补结果持久化和空态引导。
- **网页导航**结构完整，唯一可感知的缺陷是在线镜像的目录高亮不跟滚动、没有当前项语义。
- 做得好、本次明确不列入问题的地方：CodeStats 的扫描取消与进度轮询；PdfViewer 的加载竞态处理与三条内容上限；DocLint 的修复前影响范围预览、删除影响文件清单；ImageGen 的删除影响确认、重试成本提示、失败任务错误直显。

### 问题索引

| 编号 | 严重度 | 页面 | 问题 | 工作量 |
| --- | --- | --- | --- | --- |
| NAV-1 | P2 | 网页导航 | 在线镜像目录高亮不随滚动/同步更新，无 aria-current | S |
| PDF-1 | P1 | PDF 查看器 | 无页码跳转、无键盘翻页，长文档只能逐页点 | S |
| PDF-2 | P2 | PDF 查看器 | 打开新文件失败时先销毁当前文档 | S/M |
| PDF-3 | P2 | PDF 查看器 | 注释高亮层不可点击 | S |
| PDF-4 | P2 | PDF 查看器 | 画布未按 devicePixelRatio 渲染，缩放屏发虚 | S |
| PDF-5 | P2 | PDF 查看器 | 错误弹窗原样显示异常字符串且标题重复 | S |
| B64-1 | P2 | Base64 | 解码文本框自建拖拽入口，绕过 FileDropzone 校验 | S |
| B64-2 | P2 | Base64 | 大 Base64 无输入上限，停顿即全量 IPC | M |
| B64-3 | P2 | Base64 | 勾选 MIME 前缀静默重置 URL-safe/填充开关 | S |
| B64-4 | P2 | Base64 | 「清空」一键丢弃粘贴内容，无确认/撤销 | S |
| DOC-1 | P1 | 文档体检 | 每次改规则都中断并全量重检，取消清空上次结果 | M |
| DOC-2 | P1 | 文档体检 | 移除/更换文件无确认，丢弃报告与未下载的修复副本 | S |
| DOC-3 | P2 | 文档体检 | 「对外交付」与「严格」规则集完全相同，同时显示当前 | S |
| DOC-4 | P2 | 文档体检 | 删除自定义预设无确认/撤销 | S |
| DOC-5 | P2 | 文档体检 | 规则执行失败被当作文档警告计入结果 | M |
| DOC-6 | P2 | 文档体检 | 修复失败项计入「N 项修改」；复检失败仍报成功 | S |
| DOC-7 | P2 | 文档体检 | 修复后无法对比修复前后，reportMode 只写不读 | M |
| DOC-8 | P2 | 文档体检 | 载入文件后 Ctrl+O 失效 | S |
| CS-1 | P2 | 代码量统计 | 扫描结果不持久化，切页/刷新即丢 | M |
| CS-2 | P2 | 代码量统计 | 空态没有引导 | S |
| IMG-1 | P1 | 生图 | 生成结果从不进入工作台，完成无提示 | M |
| IMG-2 | P2 | 生图 | 复用历史参数不切视图、无反馈 | S |
| IMG-3 | P2 | 生图 | 任意历史操作锁死整个工作台 | S |
| IMG-4 | P2 | 生图 | 蒙版工具无 aria-pressed，也无撤销 | M |

## 3. 逐条问题

### 3.1 网页导航（NavPage）

#### NAV-1 [P2] 在线镜像目录高亮不与滚动/同步同步，且没有当前项语义

- **位置**：`src/pages/NavPage.tsx:288`（`activeTocTarget` 唯一写入点之一）、`:355-358`（点击时设置并滚动）、`:129-190`（目录渲染与高亮判断 `:155`、`:173`）、`:368-371`（payload 变化后未重置）。
- **现象**：`activeTocTarget` 只在点击目录时更新；镜像列表滚动时没有任何滚动监听或 IntersectionObserver 更新它；重新同步（payload 变化）后也不清空。目录按钮只有背景色，没有 `aria-current`。
- **影响**：用户用滚轮浏览到别的分组时，目录仍高亮旧项，容易误判当前位置、点错分组；读屏用户无法知道当前所在分组。
- **建议**：用 IntersectionObserver（或 onScroll + section offset）维护当前 section id，与点击共用同一状态；payload 变化时清空；给当前项加 `aria-current="location"`。
- **工作量**：S。**风险**：低（仅目录状态，不影响滚动与打开链接）。

其余方面（本地导航的空态引导、打开链接失败的 toast、加载骨架、同步中的禁用）没有发现需要进清单的问题。

### 3.2 PDF 注释查看器（PdfViewerPage / components/pdf）

#### PDF-1 [P1] 长文档没有页码跳转与键盘翻页

- **位置**：`src/pages/PdfViewerPage.tsx:491-515`（工具栏只有「上一页」「下一页」），`:501-503`（页码是只读 Badge），`:550-555`（PDF 滚动区只有 tabIndex，无 onKeyDown）。
- **现象**：没有任何页码输入、缩略图、跳页入口，也没有 PageUp/PageDown/←/→ 处理；唯一能间接跳页的是左侧注释列表，只覆盖有注释的页。
- **影响**：阅读几百页、无注释的 PDF 时要点击几百次「下一页」；注释索引完成后仍无法快速确认「第 120 页长什么样」。
- **建议**：页码 Input（1..totalPages，Enter 跳转）或下拉；滚动区聚焦时支持 PageUp/PageDown、←/→；补一个「适应宽度」按钮（与现有 50%–300% 缩放共用状态），并显示当前缩放百分比。
- **工作量**：S。**风险**：低（注意输入越界和最后一页的焦点恢复，可复用 `useNavigationButtonFocus`）。

#### PDF-2 [P2] 打开新文件失败会先销毁当前文档

- **位置**：`src/pages/PdfViewerPage.tsx:138-145`（先 `setPdfDoc(null)`、销毁旧 loadingTask），`:146`（清空 sourcePath），`:168-170`（解析失败仅弹窗），`:194-198`（成功后才回填路径/文件名）。
- **现象**：`loadPdfFromBytes` 在解析新 bytes 之前就把当前 doc 置空并销毁；解析失败（损坏、加密、超大）后旧文档不可恢复，页面退回文件选择态。
- **影响**：误选损坏/超限文件会丢掉当前文档、页码、选中的注释，只能重新找到原文件再打开；对正在核对的长文档代价明显。
- **建议**：保留 `previousTask/previousDoc`，只有新 `getDocument().promise` 成功后才替换并销毁旧任务；失败时保持当前文档不变，仅提示。现有 `loadRevision` 竞态控制可以沿用。
- **工作量**：S/M。**风险**：中（要同时处理旧渲染任务、`sourcePath` 与新 doc 的原子切换，避免内存双份）。

#### PDF-3 [P2] 注释高亮不可点击，只能从列表反查

- **位置**：`src/pages/PdfViewerPage.tsx:557-573`（覆盖层 `pointer-events-none`，高亮 div 无点击处理）。
- **现象**：画布上能看到黄色高亮块，但点击没有任何反应；要查看某条注释只能在右侧列表里找。
- **影响**：阅读型用户第一反应是点高亮，落空后必须切到列表按页找；注释多时定位成本高。
- **建议**：高亮层改为可点击（`pointer-events-auto` 的按钮或 div + onClick），点击选中对应注释（复用 `selectAnnotation`），并滚动注释列表到该项；hover 显示内容摘要。
- **工作量**：S。**风险**：低（注意不要挡住画布的滚动/拖拽手势，可只让高亮框本身可点）。

#### PDF-4 [P2] 画布未按设备像素比渲染，Windows 常见缩放下文字发虚

- **位置**：`src/pages/PdfViewerPage.tsx:274-281`（`canvas.width = vp.width`、`canvas.height = vp.height`，无 DPR 处理，也无 CSS 尺寸反转）。
- **现象**：整库没有 `devicePixelRatio` 处理（已 grep 确认）。125%/150% 缩放下，PDF 位图按 CSS 像素渲染后再被系统放大。
- **影响**：Windows 默认缩放场景下正文与细线发虚，长时间阅读更累。
- **建议**：`const dpr = window.devicePixelRatio`；`canvas.width = Math.floor(vp.width*dpr)`、`height` 同理；CSS 宽高保持 `vp.width/height`；渲染时用 `viewport.transform` 叠加 `dpr`，并在 DPR 变化（跨屏拖动）时重渲染。
- **工作量**：S。**风险**：低（高分辨率下内存占用上升，需要保留 64MB 输入上限与缩放上限）。

#### PDF-5 [P2] 错误直接显示异常字符串，且标题与正文重复

- **位置**：`src/pages/PdfViewerPage.tsx:135`、`:169`（`加载失败：${String(e)}`）、`:302`（`渲染失败` 原样 String）、`:416`（拖拽加载失败原样 String）。
- **现象**：弹窗正文会直接出现 `InvalidPDFException`、`PasswordException` 等原始异常；`showAlert("加载失败", "加载失败：...")` 标题与正文重复；`:416` 在超限时提示「拖拽加载失败：PDF 文件超过 64 MiB 上限」，前缀与实际原因不符。
- **影响**：用户无法判断是文件损坏、加密、还是超限，也不知道该怎么办；重复文案让弹窗显得不可信。
- **建议**：按错误类型映射（损坏/加密/超过 64 MB/读取失败/渲染失败）给出下一步（例如「另存为标准 PDF」「先解除密码」）；原始异常放到弹窗的「详情」折叠里；修正拖拽分支的标题。
- **工作量**：S。**风险**：低。

### 3.3 Base64 编解码（FileBase64Page）

#### B64-1 [P2] 解码文本框自建拖拽入口，绕过 FileDropzone 的统一校验

- **位置**：`src/pages/FileBase64Page.tsx:592-605`（同一卡片里已有 FileDropzone）、`:620-636`（textarea 自己的 dragenter/dragover/drop 处理）、`:109`（与 FileDropzone 重复的 `decodeDropActive` 状态）；`src/components/ui/file-dropzone.tsx:50-79`（accept、单文件、忙碌、同文件重选的统一校验）。
- **现象**：把文件拖到 Base64 文本区会走 textarea 的私有 drop 分支，不经过 `accept`、`multiple`、忙碌禁用和 FileDropzone 的错误文案；只有 `loadDecodeFile` 内部再校验大小。与 AGENTS「文件导入统一使用 FileDropzone，点击、键盘和拖拽复用相同校验」不一致。
- **影响**：同一页面出现两个视觉上都能接收文件的区域，但规则不同（拖到文本框可以导入 dropzone 会拒绝的类型）；后续调整格式限制时容易只改一处。
- **建议**：删除 textarea 的拖拽处理，只保留 FileDropzone；若希望「粘贴区也可拖」，把 dropzone 与 textarea 合并成一个受控容器并复用 `receive`，不要复制第二套事件。
- **工作量**：S。**风险**：低（保留 `loadDecodeFile` 的可拖行为即可）。

#### B64-2 [P2] 大 Base64 输入没有上限，停顿即全量 IPC

- **位置**：`src/pages/FileBase64Page.tsx:225-294`（`inspectDecode`）、`:291`（280 ms debounce）、`:242`（整段字符串 `api.inspectBase64Payload(normalized)`）；`src/lib/base64-codec.ts:2-19`（`normalizeBase64Payload` 对整串做多次正则/`replace`）。
- **现象**：每次输入停顿 280 ms，就把 normalize 后的完整字符串（可能是几十 MB）通过 IPC 发给 Rust；前端没有输入长度上限，只有 Rust 解码后的 64 MB 上限（`src-tauri/src/commands/file_base64.rs:99-111`）。
- **影响**：粘贴/导入大 Base64 时，主线程正则 + 字符串复制 + IPC 序列化叠加，出现秒级卡顿和数倍内存峰值；用户只看到「检查中…」。
- **建议**：先本地判断 payload 长度，超过约 2 MB 停止自动检查，改为显式「检查」按钮（并提示大小）；已解码超过 64 MB 时直接给出后端同款文案；输入框旁固定显示大小上限。
- **工作量**：M。**风险**：低（只是把自动检查改成手动触发）。

#### B64-3 [P2] 勾选 MIME 前缀会静默重置 URL-safe / 填充，且禁用无解释

- **位置**：`src/pages/FileBase64Page.tsx:167-173`（`handleWithMimeChange` 强制 `urlSafe=false`、`padding=true`）、`:500-506`（两个开关 `disabled={withMime}`，没有说明）。
- **现象**：用户先选 URL-safe，再勾选「包含 MIME 前缀」，两个开关被重置并禁用，界面没有任何原因说明。
- **影响**：用户以为输出仍是 URL-safe，或不知道为什么开关点不动；结果格式与预期不符时需要反推。
- **建议**：data URI 确实只能用标准 Base64 时，在开关旁显示禁用原因（例如「data: 前缀要求标准 Base64」），或保留用户设置、只在生成 data URI 时忽略并提示。
- **工作量**：S。**风险**：低。

#### B64-4 [P2] 「清空」一键丢弃粘贴内容，无确认/撤销

- **位置**：`src/pages/FileBase64Page.tsx:577-590`。
- **现象**：点击即清空 `decodeInput`、文件名、预览与状态；没有确认、没有撤销、没有 toast。
- **影响**：用户粘贴了大段 Base64 或从文件导入后误点，需要重新获取原始内容。
- **建议**：有内容时用确认（或 toast 附带「撤销」一次）；至少保留最近一次清空快照。
- **工作量**：S。**风险**：低。

除此之外，编码区的 FileDropzone、忙碌禁用、输出截断提示（32,768 字符）、保存路径授权和错误 toast 都符合仓库约定。

### 3.4 文档体检（DocLintPage / lib/office-lint）

#### DOC-1 [P1] 每次勾选规则都会中断并全量重跑，取消/重跑会清空上次结果

- **位置**：`src/pages/DocLintPage.tsx:326-337`（`commitDisabled` 直接调用 `runLint`）、`:339-347`（单条规则）、`:616-628`（规则 Checkbox）、`:236-270`（`runLint` 先 abort 再 `setReport(null)`，`:259` 在 AbortError 分支也清空）；`:626` 的复选框在 busy 时未禁用。
- **现象**：任何一次勾选/取消、分类全选、预设应用都会立即取消当前检查、重新解析文件并跑全部启用规则；结果区在新一轮开始和取消时都被清空。
- **影响**：用户想调 5 条规则，就会触发 5 次完整的解压/解析/规则执行，结果区反复消失、进度条反复重来；点「取消」也会丢掉上一次完整结果，只能再等一次。对 10–50 MB 文档尤其明显。
- **建议**：规则变更只更新 `disabledIds` 并标记「规则已更改，请重新检查」；或 500 ms debounce，且在新结果成功前保留旧报告；取消时保留旧报告；busy/fixing 期间禁用规则复选框与预设应用。
- **工作量**：M。**风险**：中（要同时调整预设页「应用预设会立即重新检查」的文案与行为）。

#### DOC-2 [P1] 「移除文件」/「更换文件」无确认地丢弃报告和未下载的修复副本

- **位置**：`src/pages/DocLintPage.tsx:312-324`（`reset` 清空 source/report/fixed）、`:856-858`（纯图标「移除文件」按钮，无 disabled/无确认）、`:296-299`（`handleFiles` 更换文件时直接 `setFixed(null)`）、`:830`（修复副本标记）、`:952-981`（唯一的一份修复副本只存在内存，下载入口 `:964-967`）。
- **现象**：垃圾桶图标一点，当前文件、检查报告、修复副本全部清空，没有任何确认、撤销或 toast；「更换文件」也会静默丢弃已生成的修复副本。
- **影响**：修复副本未下载时误点即永久丢失（原文件不受影响，但需要重新修复）；报告也需重跑。属于范围内最隐蔽的数据丢失点。
- **建议**：存在 `report` 或 `fixed` 时弹确认，明确「未下载的修复副本将丢失」；更换文件同样确认；移除成功后给 toast 或提供一次撤销；按钮加 `data-agent-confirm`（AGENTS 约定）。
- **工作量**：S。**风险**：低。

#### DOC-3 [P2] 两个内置预设规则集完全相同，且会同时显示「当前」

- **位置**：`src/lib/office-lint/presets.ts:48-76`（「对外交付」与「严格」都是 `enabledRuleIds: [...all]`）、`src/pages/DocLintPage.tsx:663-666`（`isPresetActive` 比较 disabled 集合是否相等）、`:694-731`（两个卡片都会渲染「当前」并禁用按钮）。
- **现象**：在默认状态下应用「对外交付」后，「严格」也会显示「当前」；两者的描述一个说开启全部规则，一个说「不省略任何检查项」，实际规则完全相同。
- **影响**：预设列表出现两个等价项，用户无法理解差异，也不知道自己当前到底是哪个预设；维护上也是一种重复。
- **建议**：合并/删除其中一个，或让「严格」真正不同（例如包含所有 info 级与实验规则）；`isPresetActive` 改为记录「当前应用的预设 id」，而不是用集合相等反推。
- **工作量**：S。**风险**：低（已保存的用户自定义预设不受影响）。

#### DOC-4 [P2] 删除自定义预设无确认/撤销，写入失败也没有兜底

- **位置**：`src/pages/DocLintPage.tsx:685-689`（`removePreset` 直接删除并 toast）、`:721-729`（删除按钮）；`src/lib/office-lint/presets.ts:199-206`（`writeCustomPresets` 可能抛错）。
- **现象**：点击即永久删除 localStorage 中的自定义预设，没有确认；`deleteCustomPreset` 抛出的错误在事件处理器里未捕获，只会静默失败。
- **影响**：误点会丢失手工维护的规则组合；用户没有导出/恢复入口。
- **建议**：确认对话框或 5 秒内可撤销的 toast；对删除失败给出错误提示。
- **工作量**：S。**风险**：低。

#### DOC-5 [P2] 规则执行失败被当作文档警告，计入结果和导出报告

- **位置**：`src/lib/office-lint/engine.ts:147-160`（规则抛错 → `severity: "warning"`、`message: "规则执行失败：..."` 的 issue）、`src/pages/DocLintPage.tsx:389-398`（按 issue 统计严重度）、`:917-950`（警告计数）、`src/lib/office-lint/report.ts:51-67`（写入 Markdown 报告的问题表）。
- **现象**：检查器自身失败会变成一条「文档警告」，进入警告数、严重度筛选、修复建议与导出报告，与真实文档问题混在一起；规则列表的计数徽标也会因此显示有问题的文档。
- **影响**：用户会误以为文档有缺陷，甚至据此判断交付质量；报告数字失真，且规则 bug 被掩盖。
- **建议**：引擎单独返回 `ruleErrors`（ruleId/message），UI 顶部提示「N 条规则未能执行」并可展开，不计入 error/warning 计数；导出的 Markdown 单独列一节。
- **工作量**：M。**风险**：低（需要同步改报告格式与类型）。

#### DOC-6 [P2] 修复失败项计入「N 项修改」，复检失败仍提示成功

- **位置**：`src/lib/office-lint/engine.ts:196-205`（失败的修复写成 `message: "修复失败：..."` 的 change）、`src/pages/DocLintPage.tsx:433-436`（`pendingChanges` 过滤失败项）、`:534-541`（`setFixed` 保存未过滤的全部 changes；`await runLint` 失败后仍 toast「已生成修复副本」）、`:952-961`（横幅用 `fixed.changes.length` 显示「N 项修改」，`remainingIssues` 在 report 为 null 时为 0）。
- **现象**：确认对话框和成功 toast 使用的是过滤后的成功条数，但修复横幅的「N 项修改」用未过滤的 `fixed.changes.length`，失败项也被算进去；`confirmFix` 不检查 `runLint` 的结果，复检失败（report 被清空）时仍 toast「已生成修复副本」，并因 `remainingIssues = 0` 显示「剩余 0 个问题」。
- **影响**：用户会以为全部修改成功、修复后零问题，实际存在失败项或复检没跑成；这是质检工具最不该有的不可信状态。
- **建议**：`FixChange` 增加 `applied: boolean`，计数只用成功项；失败项在明细中单独标注；`runLint` 失败时提示「修复副本已生成，但复检失败」并不显示剩余问题数。
- **工作量**：S。**风险**：低。

#### DOC-7 [P2] 修复后无法对比修复前后，`reportMode` 只写不读

- **位置**：`src/pages/DocLintPage.tsx:195`（`const [, setReportMode]`）、`:252`、`:299`、`:316`（唯一写入），全文件没有任何读取；`:540`（复检后直接用修复副本的报告覆盖 `report`）。
- **现象**：一旦生成修复副本，结果区只剩修复副本的检查结果；原文件的报告被替换，无法回答「修掉了多少、还剩多少」。`reportMode` 这个状态是半成品，说明曾经计划过原文件/修复副本的切换。
- **影响**：修复前后对比只能靠记忆或重新打开原文件；对以「体检」为核心的页面，可信度受损。
- **建议**：保留原始 `report` 与修复后 `report` 两份，结果区加「原文件 / 修复副本」切换（正好复活 `reportMode`），摘要同时显示两次计数差异。
- **工作量**：M。**风险**：低（要注意规则变更后两份报告都要重跑或失效）。

#### DOC-8 [P2] 载入文件后 Ctrl+O 失效

- **位置**：`src/pages/DocLintPage.tsx:837-843`（载入后「更换文件」使用 `variant="button"`）、`src/components/ui/file-dropzone.tsx:129-131`（只有 `variant="area"` 才挂 `data-workbench-command="open"` 与 `Control+O` 提示）、`src/lib/workbench-keyboard.ts:45-56`（找不到目标就静默返回）。
- **现象**：空态的文件选择区声明了 Ctrl+O；载入文件后唯一入口「更换文件」没有该命令，全局 Ctrl+O 静默失效。
- **影响**：快捷键在页面生命周期中途失效，用户会以为快捷键坏了；与 AGENTS 的快捷键承诺不一致。
- **建议**：让「更换文件」的 FileDropzone 也挂 `data-workbench-command="open"`，或给 variant 增加该能力；保证任一状态下只有一个导入入口声明 Ctrl+O。
- **工作量**：S。**风险**：低。

### 3.5 代码量统计（CodeStatsPage / components/code-stats）

> 该页整体质量很高：取消统计、400 ms 进度轮询、错误/警告展开、条件变更提示、文件明细截断提示、CSV/JSON 导出（含公式注入防护）、分页焦点恢复、`aria-live` 都有；未发现 P0/P1。以下两条只是锦上添花。

#### CS-1 [P2] 扫描结果不持久化，切页/刷新即丢

- **位置**：`src/pages/CodeStatsPage.tsx:36`（`report` 只是组件 state）、`:108-111`（成功后 `setReport`）、`:273-305`（报告与导出入口只依赖该 state）。
- **现象**：离开路由或刷新窗口后必须重新扫描整个目录；没有「上次结果」或缓存键。
- **影响**：大仓库扫描耗时较长，用户切到别的工具再回来（或应用重启）后结果和导出上下文都没了。
- **建议**：把最近一次报告放进 TanStack Query 缓存（key 由 root/options 组成）或 localStorage（可只持久化汇总+前 N 条文件明细），回来显示「恢复上次结果」。
- **工作量**：M。**风险**：低（注意文件明细 20k 条的存储上限）。

#### CS-2 [P2] 空态没有引导

- **位置**：`src/pages/CodeStatsPage.tsx:273-278`（只有一张虚线框和标题「从一个代码目录开始」）。
- **现象**：缺少一句说明「选择目录后开始统计」与指向「选择目录」的主操作；也没有复用 `EmptyState`。
- **影响**：首次进入时需要自己把空态和上方表单联系起来；页面首屏下半部是大片空白。
- **建议**：使用 `EmptyState`（icon + 描述 + 主按钮），按钮聚焦目录输入或直接打开目录选择。
- **工作量**：S。**风险**：低。

### 3.6 GPT-Image 生图（ImageGenPage / components/image-gen）

#### IMG-1 [P1] 生成结果从不进入工作台，任务完成也没有提示

- **位置**：`src/pages/ImageGenPage.tsx:172-177`（`results`/`resultTask`/`resultContext` 三个视觉状态）、`:372-387`（`loadTaskResults` 只 `setPreview`，不写 results）、`:659-669`（「查看修改结果」要求 `results.length > 0`，永远不出现）、`:680-695`（工作台预览与删除依赖 `resultTask`）、`:247-258`（共享给其他实验室的资源来自 `results`）、`:727`（历史只是打开预览）、`:120-125`（仅轮询刷新任务列表）、`:359-370`（切换生成/修改时清空）。
- **现象**：全文件没有任何在任务完成时写 `results`/`resultTask` 的路径；除了清空和删除分支，这三个状态永远是空。任务成功后只刷新 `tasks`，工作台中央始终显示参考图/原图或空图标；「查看修改结果」永远不会出现；工作台的删除按钮（`resultTask && ...`）与「生成结果共享给其他实验室」（`resources` 的 `generated-*`）始终不可达。窄窗口（<80rem）历史折叠在 Sheet 里，完成时既没有系统通知（`showSystemNotification` 只在 NLP 使用），也没有 toast，按钮上只剩一个总数计数。
- **影响**：用户提交后看不到图，也不知道什么时候好；必须自己点「队列与历史」→「N 张图片」才能看到结果。工作台的「查看修改结果」、删除刚生成的图、把生成结果传给其他实验室三项能力实际失效，是本次审计最严重的问题。
- **建议**：监听 `tasks`，在任务从 queued/running 变为 succeeded 时调用 `readImageGenTaskResults` 填充 `results`/`resultTask`（必要时自动切到工作台并滚动到预览）；完成时 toast，应用在后台时用 `showSystemNotification`（它的默认路由就是 `/image-gen`）；保留历史 Dialog 作为浏览入口；切换生成/修改时不要无条件清空结果。
- **工作量**：M。**风险**：中（并发完成、重试任务、删除后索引映射、旧结果覆盖新结果都要处理）。

#### IMG-2 [P2] 复用历史参数不切视图、无成功反馈

- **位置**：`src/pages/ImageGenPage.tsx:507-543`（`reuseTask` 填充参数，未 `setView`、无 toast）、`src/components/image-gen/ImageGenHistory.tsx:125-135`（复用按钮）、`src/pages/ImageGenPage.tsx:782-789`（图库视图仍显示历史侧栏）。
- **现象**：在「图库」视图或宽屏历史侧栏里点「复用参数」，参数与提示词被写入工作台，但界面仍停留在图库，没有任何提示。
- **影响**：看起来像按钮没反应，用户会重复点击或放弃该功能。
- **建议**：复用后 `setView("workspace")` 并 toast「已填入该任务参数」；若当前已有未提交的提示词，先确认覆盖。
- **工作量**：S。**风险**：低。

#### IMG-3 [P2] 任意历史操作都会锁死整个工作台

- **位置**：`src/pages/ImageGenPage.tsx:90`、`:333`（`busy = submitting || servicesLoading || historyBusy`）、`:372-387`、`:700-709`、`:819-824`。
- **现象**：打开历史结果（读取全部图片 base64）、进入修改模式、规划删除都会 `setHistoryBusy(true)`，而 `busy` 同时控制提示词输入、提交按钮、模式 Tabs、侧栏与删除按钮。
- **影响**：用户只是想预览一张历史图，提示词输入框和提交按钮就被禁用，无法继续准备下一次生成；读图越慢，锁得越久。
- **建议**：把 `historyBusy` 只用于历史列表和相关按钮；提示词/提交只受 `submitting || servicesLoading` 影响。
- **工作量**：S。**风险**：低。

#### IMG-4 [P2] 蒙版工具没有可访问状态，也没有撤销

- **位置**：`src/components/image-gen/ImageGenMaskEditor.tsx:182-201`（画笔/橡皮只有 `title`，无 `aria-label`、无 `aria-pressed`）、`:215-228`（「清除」直接清空所有笔画，无确认）、`:137-165`（无撤销栈）。
- **现象**：当前工具只靠按钮 variant 表达，读屏无法知道选中了画笔还是橡皮；画错一笔只能整体清除重画；「清除」没有确认或撤销。
- **影响**：键盘/读屏用户无法操作蒙版；精细蒙版被打断后只能重画。
- **建议**：给两个按钮加 `aria-label`+`aria-pressed`；实现最后 N 笔撤销（按钮 + Ctrl+Z）；「清除」前确认或提供一次撤销。
- **工作量**：M。**风险**：低（撤销栈需要与 `strokes` 状态同步）。

## 4. 建议优先修的前 5 项

1. **IMG-1（P1，M）**：接通生图结果 → 工作台，并在完成时提示。这是当前唯一「核心结果看不到」的问题，修完后 IMG-2/IMG-3 才有意义。
2. **DOC-1（P1，M）**：规则勾选改为「标记待重检」，取消/失败保留上次报告，busy 时禁止改规则。它决定规则面板是否可用。
3. **DOC-2（P1，S）**：移除/更换文件时确认并提示未下载的修复副本；顺手补 `data-agent-confirm` 与 toast。成本最低、直接避免数据丢失。
4. **PDF-1（P1，S）**：页码跳转 + 键盘翻页（+ 适应宽度）。一条独立的小改动就能让几百页文档可用。
5. **B64-1/B64-2（P2，S/M）**：删掉 textarea 的第二套拖拽入口，收拢到 FileDropzone；同时给大 Base64 输入加阈值和手动检查。一次导入路径改造，同时解决规范与卡顿。

接下来建议按序处理：DOC-3（预设重复，S）、DOC-4（删除预设确认，S）、PDF-2（失败不丢文档，S/M）、PDF-3（高亮可点，S）、IMG-4（蒙版撤销/语义，M）。

## 5. 无法从代码确认的部分

1. **未实机运行**（按只读约束）：所有布局、截断、窄窗口、Mica/主题、DPI 的观感结论都需要在桌面端复核；PDF-4 的「发虚」是按渲染尺寸推断，未截图验证。
2. **ImageGen 的结果链路**：结论基于「全仓库没有写 `results` 的路径」这一静态事实；建议实机提交一次任务确认（若有未提交的本地分支/未入库代码，可能改变结论）。
3. **原生文件选择返回形态**：`FileBase64Page` 的 `File.path` 分支、`openDialog` 失败后的 `pickFileForBase64` 回退，取决于平台实现，未运行验证；但两条分支最终都受 Rust 64 MB 上限保护。
4. **WebStack 镜像数据形状**：TOC 对空 heading、重复 `group.name` 的处理只在特定数据下出现（空 heading 会渲染空按钮、同名分组会撞 React key），未查看用户真实缓存。
5. **PDF 索引耗时**：`MAX_PDF_INDEXED_PAGES = 1000`，逐页 `setTimeout(0)` 的索引在多快的机器上会明显拖延，未实测；也未验证「取消索引」缺失在真实长文档中的体感。
6. **office-lint 规则正文**：约 94 条规则、四个 rules 文件（docx 20 / excel 33 / pdf 15 / pptx 26）只核对了接口与执行框架，未逐条审计规则判定是否正确；DOC-5 只针对「规则抛错被当作文档警告」这一机制。
7. **生图网关/Rust 队列**：运行中任务不可取消是后端有意限制（`image_gen_queue.rs:276-278`「仅能取消尚未提交的排队任务」），未读网关超时时间，无法判断用户实际会等多久。
8. **可访问性**：aria/tabIndex/title 结论来自代码，未用读屏或键盘完整走查；「title 可作为可访问名称」属于实现依赖，规范上仍建议显式 `aria-label`。
9. **跨域问题**只顺带记录（如 `ImageGenPreview` 的 base64 解码未 memo、其他页的 `QueryErrorState` 统一显示原始错误），不作为本清单主体。

## 6. 附：死代码 / 半成品线索（不计入 24 条问题）

- `src/pages/DocLintPage.tsx:195` 的 `reportMode` 只写不读（已并入 DOC-7 的证据）。
- `src/lib/office-lint/presets.ts:225` `ruleIdsForPreset` 与 `engine.ts:100` `defaultRuleIds` 全仓库无调用；属于可清理的导出。
- `src/pages/FileBase64Page.tsx:364` 判断 `text === "编码中…"`，但编码期间 `encodeOutput` 是空串，这个分支不可达。
- `src/pages/ImageGenPage.tsx:459-477` 是「删除后同步工作台结果」的分支，依赖永远为空的 `resultTask`；工作台删除按钮（`:691-693`）因此同样不可达（已并入 IMG-1）。
- `src/pages/ImageGenPage.tsx:830-836` 两个 `TabsContent` 渲染同一个 `workspace`：虽然非激活面板会卸载，但每次切换都会重挂载侧栏/预览并重新读取缩略图；修 IMG-1 时可顺手把 `workspace` 只渲染一次或提到 Tabs 外层。

