# 资产中心与云服务：功能体检（只读审计）

- 日期：2026-12-05
- 范围：资产中心壳、模型仓库、显存估算、商店软件、素材搜索、EC2 机器
- 方式：只读静态阅读源码与只读查看 Rust 命令实现；未修改 `src/`、`src-tauri/`、`tests/`，未启动构建、未运行 npm/cargo。所有结论均可按文中的 `文件:行` 复核。
- 判定口径：只收录改动后用户可感知的问题；纯风格、纯重构、需设计稿的项不列入。

## 1. 范围与文件清单

| 对象 | 文件 | 规模 | 备注 |
| --- | --- | --- | --- |
| 资产中心壳 | `src/pages/AssetCenterPage.tsx` | 10 行 | 旧书签兼容重定向 |
| 模型仓库 | `src/pages/ModelResourcesPage.tsx` | 662 行 | 四个页签：下载模型 / Ollama Library / 本机模型 / 模型列表 |
| 模型列表组件 | `src/components/model-inventory.tsx` | 215 行 | 模型记录聚合、类型标签、筛选 |
| 仓库文件操作 | `src/components/RepositoryFileActions.tsx` | 58 行 | 批量操作条（已带 `data-agent-confirm`） |
| 下载进度条 | `src/components/asset-progress.tsx` | 31 行 | 行内进度 |
| 显存估算 | `src/pages/ModelMemoryPage.tsx` | 566 行 | 远程/本地两种来源 |
| 商店软件 | `src/pages/StoreAppsPage.tsx` | 379 行 | 解析商店链接 + 收藏检查 |
| 素材搜索 | `src/pages/MaterialsPage.tsx` | 769 行 | 图标与 SVG / 图片 / Logo 三页签 |
| 素材-图片 | `src/components/materials/ImageMaterialsPanel.tsx` | 964 行 | Unsplash 搜索与下载 |
| 素材-Logo | `src/components/materials/LogoMaterialsPanel.tsx` | 550 行 | 品牌 Logo 搜索与导出 |
| 素材-取色 | `src/components/materials/MaterialColorPicker.tsx` | 257 行 | HSV + 十六进制取色弹出层 |
| EC2 页面 | `src/pages/Ec2Page.tsx` | 399 行 | 嵌在 `ToolConfigLayout` 的「实例」页签 |
| EC2 表格 | `src/components/ec2/Ec2InstanceTable.tsx` | 129 行 | 项目 DataGrid + 超阈值虚拟化 |

同时阅读的共享件与依赖（用于判断「该用而未用」或行为来源）：

- `src/components/layout/{EmptyState,QueryErrorState,PageSkeletons,ToolPageHead,PageShell,ToolConfigLayout,ConfirmProvider}.tsx`
- `src/components/ui/{field,dialog,toast}.tsx`、`src/lib/{feedback,command-error,toast,toolbox-storage,store-apps,materials,ec2-tracking,connection-error,preview-grid-navigation}.ts*`
- `src/hooks/{useQueries,useMutations,useEc2Tracking,useDesktopTask}.ts*`
- 后端：`src-tauri/src/commands/{model_resources.rs,model_resources_library.rs,materials.rs,store_apps.rs,ec2.rs}`、`src-tauri/src/ec2.rs`
- 依赖测试：`tests/{model-resources-page,ec2-page,materials-page,ec2-tracking,asset-center-loading}.test.tsx`
- UI SDK toast 实现：`node_modules/@ui-sdk/core/dist/components/toast/toaster.js`（用于确认是否存在同文案去重）

## 2. 结论摘要

- 未发现 P0；1 项 P1，13 项 P2（含 2 项低优先），另有 5 条观察不列入清单。
- 共性优点：这 6 个页面整体完成度较高——错误用 `formatError`/`QueryErrorState`，EC2 有明确的空态、错误态、键盘滚动区与行标题，素材页有取消搜索、任务栏进度、导出取消与焦点回位，商店页有 `aria-live` 计数。
- 主要短板集中在四类：
  1. **长任务生命周期**：模型下载离开页面即取消且无提示；商店「检查全部」无进度、无取消。
  2. **危险/失败操作的反馈分级**：EC2 失败弹两条 toast、强制关机确认不标记危险；素材导出被取消却报红色错误。
  3. **空态与「未加载」混淆**：模型仓库「模型列表」从不自动读取，显示成 0/0 的空表。
  4. **输入规模**：仓库文件清单全量渲染并用数组线性查找判断选中；批量操作缺少进度语义。
- 各页一句话：
  - `AssetCenterPage`：10 行兼容重定向，**该页无明显问题**。
  - `ModelResourcesPage`：功能最全、问题也最集中（P1 1 项 + P2 3 项），主要是「模型列表」首屏、长任务提示与大仓库文件清单。
  - `ModelMemoryPage`：字段与结果分区清晰，问题集中在「校验错误离字段太远」「改参数后旧结果不标记」。
  - `StoreAppsPage`：查询/收藏结构清楚，缺的是取消收藏的确认与批量检查的进度。
  - `MaterialsPage` / `ImageMaterialsPanel` / `LogoMaterialsPanel`：三页签状态保留、取消与焦点处理都不错；Logo 有一处「假重试」，素材有错误分级与 200 上限静默截断。
  - `Ec2Page` / `Ec2InstanceTable`：错误/空态/操作后果文案是本次范围里最扎实的；剩双 toast 与轮询导致的按钮抖动。

## 3. 逐条问题

### A-01 模型仓库「模型列表」首次打开不读取记录，显示为 0/0 的空表（P1）

- 位置：`src/pages/ModelResourcesPage.tsx:62`、`src/pages/ModelResourcesPage.tsx:578-593`；`src/components/model-inventory.tsx:74-80`、`src/components/model-inventory.tsx:154-159`
- 现象：`records` 初值为 `null`，只有「下载/恢复完成」或点击「刷新模型列表」才会 `setRecords`（该文件内仅 179、204、583 三处写入）。`ModelInventory` 在挂载时只读取 NLP 缓存与标签，`records === null` 时既不显示加载态也不显示空态，顶部计数直接是「显示 0 / 0 个模型版本」。
- 影响：用户点进「模型列表」看不到已下载的模型文件（只看到 Tokenizer/Embedding 缓存条目），会以为下载失败或记录丢失；「刷新模型列表」听起来像刷新一份已加载的列表，而不是首次读取。
- 建议改法：把 `Tabs` 改为受控，首次切到 `records` 时触发一次读取（或直接在该页签挂载时读取）；`ModelInventory` 增加 `records === null` 的骨架/空态，文案改为「尚未读取本机模型记录」，按钮改成「读取模型列表」。
- 工作量：S
- 风险：低。首次进入会扫描模型目录，属于磁盘 I/O；如担心卡顿，可在页签激活后延迟 200ms 再读，或保留「读取」按钮但补空态。

### A-02 素材导出被用户取消后显示为红色错误「任务已取消」（P2）

- 位置：`src/pages/MaterialsPage.tsx:196-204`、`src/pages/MaterialsPage.tsx:727-731`；对照 `src/components/materials/ImageMaterialsPanel.tsx:324-328`；后端 `src-tauri/src/commands/materials.rs:57`、`src-tauri/src/commands/materials.rs:379`
- 现象：`materials_cancel` 让导出 Promise 以「任务已取消」拒绝，`MaterialsPage` 的 catch 无条件 `setExportError(String(e))`，于是用户在导出对话框里主动点「取消导出」后，看到的是破坏性样式的红字。图片页签已按「任务已取消」分流到 `setExportNotice`，两处行为不一致。
- 影响：用户无法区分「我取消了」和「导出失败」；可能重复点击导出、重复选择保存位置。
- 建议改法：在 catch 中识别取消（比对消息前缀或维护 cancelled 标志），写入 `setExportNotice`（如「已取消导出，所选素材已保留」）；与 `ImageMaterialsPanel` 抽同一个「导出结果分流」辅助函数。
- 工作量：S
- 风险：低。

### A-03 模型下载在离开页面时被静默取消，界面没有任何提示（P2）

- 位置：`src/pages/ModelResourcesPage.tsx:78-85`；行为已被测试固化：`tests/model-resources-page.test.tsx:185-235`
- 现象：卸载时对所有活动 job 调用 `modelResources({ action: "cancel" })`；页面上没有「下载中」的常驻指示，也没有「离开此页会取消」的说明，返回后组件状态全部重置。
- 影响：几十 GB 的模型下载在切到其它工具页后停止，用户回到页面只看到空白表单，不知道是被取消；只能到「模型列表」里找到 `partial` 记录再点「恢复下载」。
- 建议改法：最小改动是在下载状态区写明「离开此页会取消当前下载，已下载分片保留、可恢复」；更好的是全局任务指示（跨页面保留 job 状态）并在路由离开时确认。
- 工作量：S（仅文案）/ M（跨页面任务态）
- 风险：中。取消行为是刻意设计且有测试断言；改「提示」不会破坏测试，改「保留后台任务」会动到 Rust job 生命周期与测试。

### A-04 EC2：失败弹两条 toast；强制关机确认与普通操作同色、无后果说明（P2）

- 位置：`src/pages/Ec2Page.tsx:106-113`、`115-126`、`128-139` 与 `src/hooks/useMutations.ts:48-51`、`73-76`、`98-100`；`src/pages/Ec2Page.tsx:115-118`、`368-373`；`src/components/layout/ConfirmProvider.tsx:85-93`
- 现象：三个 mutation 的 `onError` 已经 `toast.error` 一次，页面 `handleStart/Stop/Reboot` 的 catch 又调用 `notifyOperationError` 一次（UI SDK toaster 按自增 id 入队，不做文案去重，见 `node_modules/@ui-sdk/core/dist/components/toast/toaster.js:55-69`），同一次失败会出现两条提示；强制关机失败时一条写「关机失败」、一条写「操作失败」。同时「强制关机」走默认 `showConfirm`，确认按钮是普通主色（`ConfirmProvider.tsx:88` 只在 `danger` 时染红），文案也没有写「立即断电、未保存数据可能丢失」。
- 影响：高频操作失败时提示噪音翻倍且标题不一致；强制关机这一不可逆操作在外观上与重启、查看详情无法区分，误点代价高。
- 建议改法：只保留一层 toast（建议保留 mutation 层，页面 catch 仅处理需要页面态的情况），并让关机标题按 `force` 区分；强制关机调用 `showConfirm` 时传 `{ danger: true, confirmText: "强制关机" }`，message 写明断电与数据风险。
- 工作量：S
- 风险：低。`tests/ec2-page.test.tsx:115-123`、`135-143` 断言了 `notifyOperationError` 被调用，改动需同步更新测试；这也说明当前是两处都发。

### A-05 商店软件：取消收藏无确认、不可撤销；「检查全部」无进度且不可取消（P2）

- 位置：`src/pages/StoreAppsPage.tsx:362-369`、`83-97`、`266-273`；后端 `src-tauri/src/commands/store_apps.rs:519-527`、`451-465`
- 现象：`取消收藏` 直接调用 `store_favorite_remove` 从 `store-favorites.json` 删除条目（后端只 `retain`，没有软删除或回收），而 `baseline`（已确认版本）只在新增时初始化；重新收藏会把 `baseline` 重置为当时最新版本，历史上「已确认版本」从此丢失。「检查全部」按顺序逐条请求，仅当前行显示「正在检查…」，没有 N/M 进度、没有取消，全部结束才给一句「检查完成：N 项，M 项失败」。
- 影响：误点一次即丢失版本基准；收藏多时（最多 200）批量检查期间页面长时间无整体反馈，网络慢时无法中止。
- 建议改法：取消收藏前 `showConfirm`（danger）或在删除后提供撤销 toast；批量检查显示「第 i/N」并允许取消，失败项在列表内标记。
- 工作量：S
- 风险：低。

### A-06 显存估算：校验错误落在结果区；参数变化后旧结果不标记过期；已选权重文件被静默重置（P2）

- 位置：`src/pages/ModelMemoryPage.tsx:121-160`、`190`、`208`、`232`、`251`、`426-430`；`src/components/ui/field.tsx:25-31`、`44-48`；`src/pages/ModelMemoryPage.tsx:86-91`、`267`、`280-299`
- 现象：
  1. 各字段的校验失败都 `setError(...)`，统一渲染在右侧结果区（宽屏下与输入框隔着两栏），而 `Field` 已支持 `error`/`aria-invalid`/`aria-describedby`，页面一处都没用。
  2. `result` 只在切换来源、失败、选择本地目录时清空；修改上下文长度/批大小/权重精度/权重文件后，右侧仍显示旧「合计需求」和「推荐显存」，没有「参数已修改，请重新估算」的提示。
  3. 「读取权重文件」得到的 `fileGroups` 绑定 `fileScope`（含仓库/版本文本）；用户改一个字符后 `scopedGroups` 变为 `null`，权重文件下拉静默回到「自动」。
- 影响：用户不知道哪个输入不合格；把旧结果当成新参数结果；已挑选的分片丢失后估算精度下降。
- 建议改法：把字段级错误传给 `Field error`，并在提交时聚焦首个错误字段；结果区在输入被修改后加「参数已修改」标记或清空；权重文件列表在仓库变化时保留并标注「仓库已变更，请重新读取」。
- 工作量：S–M
- 风险：低。

### A-07 Logo 缩略图加载失败后，「点击加载预览」永远不会再加载（P2）

- 位置：`src/components/materials/LogoMaterialsPanel.tsx:338-350`
- 现象：`onError` 把 `broken[key]` 置真后，渲染的是静态文案「点击加载预览」；但外层按钮的点击只做 `setCurrent` + `revealDetails`，没有清 `broken`，`broken` 也不会随搜索重置。
- 影响：一次网络抖动后该 Logo 缩略图永久停留在占位，且文案承诺「点击加载」却没有效果；用户只能换关键词或重开页面。
- 建议改法：点击时清除该 key 的 `broken` 以重试（或用 `key`/递增 epoch 强制重建 `img`）；文案改为「预览不可用，选中后可在右侧重试」。
- 工作量：S
- 风险：低。

### A-08 EC2「刷新」按钮在后台轮询期间反复变「刷新中…」并禁用（P2）

- 位置：`src/pages/Ec2Page.tsx:143`、`223-235`；`src/hooks/useQueries.ts:36`；`src/lib/ec2-tracking.ts:62-67`
- 现象：`tableLoading = instancesLoading || instancesFetching`，而按钮的禁用与标签都跟 `tableLoading` 走；只要有一次操作进入 `waiting` 跟踪，查询每 3 秒重取一次（最长 2 分钟），每次 `isFetching` 都会让按钮变成 spinner + 「刷新中…」。
- 影响：跟踪期间按钮每 3 秒闪一次 spinner 并短暂禁用，用户点击容易被吞掉；视觉上像一直卡在请求中。
- 建议改法：按钮状态只跟随 `isLoading` 或页面自己的 `refreshing`；后台轮询用独立的静态提示（如「自动跟踪中」），不动按钮。
- 工作量：S
- 风险：低。

### A-09 仓库文件清单全量渲染，选中判断用数组线性查找（P2）

- 位置：`src/pages/ModelResourcesPage.tsx:351-358`、`366-403`
- 现象：`listing.siblings.map` 一次性渲染全部文件行，每行 `selected.includes(file.rfilename)`；`全选` 时对整表 `map` 生成数组。仓库文件数可以从几十到数百（分片权重、附带小文件）。
- 影响：大仓库首屏渲染和每次勾选都可能掉帧；全选大仓库时一次性构造大数组。
- 建议改法：用 `useMemo(() => new Set(selected), [selected])` 判断选中；超过阈值（项目已有 `VIRTUAL_LIST_THRESHOLD`）改用虚拟滚动列表。
- 工作量：M
- 风险：低。

### A-10 素材的复制/打开链接失败被当作中性提示（P2）

- 位置：`src/pages/MaterialsPage.tsx:172-173`、`360-364`、`527`；`src/components/materials/ImageMaterialsPanel.tsx:286`、`295`
- 现象：`复制失败：…`、`打开链接失败：…` 被写入 `notice`，而 `notice` 是 `role="status"`、无错误色；同一区域的 `error` 才是 `role="alert"` + 破坏性颜色。
- 影响：失败信息看起来像普通状态，用户容易忽略。
- 建议改法：失败走 `setError` 或 `notifyOperationError`，成功保留 `notice`。
- 工作量：S
- 风险：低。

### A-11 素材「选择本页」在 200 项上限处静默截断（P2）

- 位置：`src/pages/MaterialsPage.tsx:378-398`、`145-153`
- 现象：超出上限时 `[...].slice(0, 200)` 直接丢弃多余项；`toggle` 超限时 `return previous`。勾选框在满 200 时虽被禁用，但用户是通过「选择本页」一次性勾选的，截断后没有任何提示。
- 影响：用户以为整页已加入导出，实际少了若干项；导出结果与预期不符。
- 建议改法：截断时写入 notice（如「已达 200 项上限，仅加入前 N 项」），或改为逐项禁用并保留可访问说明。
- 工作量：S
- 风险：低。

### A-12 ARIA 用法：`aria-label` 挂在不带角色的容器上；预览选中态用 `aria-pressed`（P2）

- 位置：`src/pages/MaterialsPage.tsx:325`、`src/pages/MaterialsPage.tsx:424`；`src/components/materials/ImageMaterialsPanel.tsx:444`；`src/components/materials/LogoMaterialsPanel.tsx:263`
- 现象：`图标库状态`、`结果布局`、`Logo 来源状态` 三处 `aria-label` 都挂在普通 `div` 上，按 ARIA 规范标签会被忽略；素材预览按钮用 `aria-pressed` 表示「当前预览」，读屏会播报为「按下」，而它并不是开关。
- 影响：读屏用户听不到这几个分组的名称；预览态语义误导。
- 建议改法：容器加 `role="group"`（或 `role="list"`）再用 `aria-label`；预览选中改用 `aria-current="true"`。
- 工作量：S
- 风险：低。

### A-13 「模型信息」面板不显示模型名（P2，低优先）

- 位置：`src/pages/ModelResourcesPage.tsx:567-575`
- 现象：点击不同模型的「信息」会把 `details` 覆盖为最后一次的 JSON，面板只有 `模型信息` 摘要，没有模型名（`/api/show` 返回体通常不含名称）。
- 影响：连续查看两个模型时分不清当前 JSON 属于哪个。
- 建议改法：把模型名与 `details` 一起存入 state，并在摘要或标题中带出。
- 工作量：S
- 风险：低。

### A-14 素材翻页被 300ms 防抖拖慢（P2，低优先）

- 位置：`src/pages/MaterialsPage.tsx:105-134`、`459-489`；同类 `src/components/materials/LogoMaterialsPanel.tsx:95-131`
- 现象：`offset` 变化与输入关键词走同一个 `scheduleDebounced(…, 300)`，翻页/切筛选也要等 300ms 才发请求（Logo 面板是 250ms）。
- 影响：翻页有可感知的停顿，连续翻页体验发木。
- 建议改法：只对 `query` 防抖；翻页/筛选立即请求（仍保留 AbortController 取消旧请求）。
- 工作量：S
- 风险：低。

## 4. 未列入清单的低优先观察

- `src/pages/ModelResourcesPage.tsx:214-218`：错误横幅在四个页签之间常驻，切到「模型列表」仍显示上一次「读取仓库」的失败。可随页签清除，或让错误跟随发起它的页签。
- `src/pages/MaterialsPage.tsx:233-241`：导出/图片/Logo 忙碌时三个页签整体禁用，没有 `title` 说明原因；用户会以为页签坏了。
- `src/pages/Ec2Page.tsx:77`、`319`：`getAlwaysShowTableActions()` 在 render 中直接读 localStorage，切换「表格常显操作」设置后当前页不会即时更新（重新进页面才生效）。
- `src/pages/ModelResourcesPage.tsx:600-610`：下载中的「取消当前任务」按钮点击后不禁用、无 pending 文案，可重复触发取消 IPC。
- `src/components/materials/MaterialColorPicker.tsx:127-139`：饱和度/亮度区域只用一个 `aria-valuenow`（饱和度），上下键改亮度但值不反映；已有 `aria-valuetext` 兜底，暂不算缺陷。

## 5. 无法从代码确认的部分

- **真实网络与耗时**：未运行应用，无法确认 AWS 权限错误、Ollama 未启动、Unsplash 限流时用户实际看到的文案与等待时长；相关分支只做了代码级核对。
- **toast 渲染密度**：已确认 UI SDK toaster 不做文案去重（`toaster.js:55-69`，每次 `add` 新 id），但同一时刻多条 toast 的实际堆叠上限/遮挡由 region 视觉决定，未实测。
- **模型记录扫描成本**：A-01 建议「页签激活即读取」，但 `records` 命令扫描 `model-resources` 目录的真实耗时没有实测；若目录很大，可能仍需要显式的「读取」按钮而非自动加载。
- **窄窗口布局**：`MaterialsPage`/`ModelMemoryPage` 的容器查询断点（`@[56rem]/page`、`xl:`）只做了代码阅读，未在真实窗口宽度下检查截断与溢出。
- **旧书签覆盖面**：`AssetCenterPage` 只把 `tab=images|store` 映射到子页，其它 `tab` 值落到 `/assets/models`；git 历史中未找到 `tab=materials|memory` 的使用记录，因此无法确认是否存在需要兼容的旧书签，不作为缺陷列出。
- **素材导出上限**：前端 200 项与后端 `materials.rs:906-915` 一致；但「同名归档不覆盖」的实际交互（保存对话框选到已存在文件时的提示位置）未实测。

## 6. 建议优先修的前 5 项

1. **A-01 模型列表首屏空白（P1）**：唯一 P1，影响「我下载的模型在哪」这一主路径；S 工作量，收益最大。
2. **A-02 取消导出显示为错误（P2）**：S 工作量，一次改动消除「取消=失败」的误导，并与图片页签对齐。
3. **A-04 EC2 双 toast + 强制关机确认（P2）**：高频失败场景 + 不可逆操作的外观，S 工作量；同时补后果文案，符合仓库「操作后果直接显示」的约定。
4. **A-03 下载离开页面静默取消（P2）**：长任务最伤信任的一类问题；先用一句文案（S）兜底，再考虑跨页面任务态。
5. **A-05 商店取消收藏无确认 + 批量检查无进度（P2）**：S 工作量，直接减少误删与长时间无反馈。

其余 P2（A-06～A-12）按页签顺手修即可；A-13、A-14 与第 4 节的观察可作为下一轮打磨。
