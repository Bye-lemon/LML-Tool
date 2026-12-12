# 前端设计规范（Design Spec）

技术选型、组件入口与状态职责见 [工程统一规范](engineering-standards.md)；本文负责视觉、交互与平台语义。

本项目统一采用 Windows 11 Fluent 视觉与交互：原生 Mica 窗口基底、轻量内容层、中性读写表面及临时浮层。浅色、深色和高对比度使用 Windows 语义配色，默认跟随系统主题与强调色。界面使用 Windows 字体栈与克制的减速动效，同时尊重系统减少动效设置。

---

## 1. 设计方向

- **动态内容布局**：默认工作区以单屏容纳输入、核心操作与预览为目标。历史、队列、日志等持续增长的内容优先置于右侧栏并独立滚动；宽度不足时使用右侧抽屉，不插入主工作区上方或下方撑高页面。生成结果中的长文本、附件和明细也应在有界区域内滚动或展开，新增内容不得把核心操作推出首屏。
- **调性**：清晰、克制的 Windows 桌面工具界面。
- **原则**：留白充足、层次靠灰阶与边框、主操作使用主题强调色实心按钮；少用装饰性渐变与大阴影。
- **差异化**：等宽键名、端口/数值的 mono 输入；标准卡片用于设置分组。

---

## 2. 字体

| 用途               | 变量          | 字体栈                                                                                                       |
| ------------------ | ------------- | ------------------------------------------------------------------------------------------------------------ |
| 正文 / 标题        | `--font-sans` | Segoe UI Variable Text, Segoe UI Variable, Segoe UI, Microsoft YaHei UI, Noto Sans SC, system-ui, sans-serif |
| 代码 / 键名 / 端口 | `--font-mono` | Cascadia Code, Cascadia Mono, Consolas, Geist Mono, Microsoft YaHei UI, monospace                            |

- 配置项键名、端口号、工具 ID 等使用 `font-family: var(--font-mono)`。
- 数字输入建议加 `font-variant-numeric: tabular-nums` 避免抖动。
- 正文默认 14px，标题使用 semibold + 紧凑字距。系统文本缩放通过根字号同步，新增控件使用 rem 并保证换行后可操作。
- 界面功能图标统一使用 **Segoe Fluent Icons**，由 `src/components/ui/fluent-icons.tsx` 封装；包括标题栏窗口控制、首页、设置导航和工具领域图标。图标用单色 `currentColor`，默认 20px，紧凑工具栏 16px；组件内部用 SVG 视图缩放，业务代码只改 `size-*` / `className`。Windows 10 回退 Segoe MDL2 Assets。应用品牌标识、用户素材及数据图表不属于功能图标。

图标规范页：`/#/design/icons`，展示业务 Segoe Fluent Icons 的码位、实际尺寸和回退规则；不作为生产导航入口。

---

## 3. 色彩

颜色定义在 `src/styles/windows-theme.css`。标题栏、侧栏与内容留白共享原生 Mica 基底，内容层使用轻量遮罩；主面板卡片、表格分组和普通控件采用半透明填充，透出 Mica 色调；代码编辑器和对话框保留稳定底色。关闭透明效果时回退到中性窗口与内容底色，布局保持不变。默认跟随 Windows 强调色；显式选择主题色的旧设置继续生效，获取系统色失败时使用默认蓝色。高对比度使用系统调色板。

| 语义                | 浅色              | 深色              | 高对比度                  |
| ------------------- | ----------------- | ----------------- | ------------------------- |
| 窗口实色回退        | #F3F3F3           | #202020           | Canvas                    |
| 内容表面            | #F9F9F9           | #272727           | Canvas                    |
| 卡片                | #FFFFFF           | #2D2D2D           | Canvas                    |
| 主文字              | #1A1A1A           | #FFFFFF           | CanvasText                |
| 次文字              | #606060           | #C5C5C5           | CanvasText                |
| 强调操作底色 / 文字 | #005FB8 / #FFFFFF | #60CDFF / #000000 | Highlight / HighlightText |
| 链接                | #003E92           | #75D5FF           | LinkText                  |
| 成功                | #0F7B0F           | #6CCB5F           | CanvasText + 文字或图标   |
| 警告                | #9D5D00           | #FCE100           | CanvasText + 文字或图标   |
| 错误                | #C42B1C           | #FF99A4           | CanvasText + 文字或图标   |
| 控件轮廓            | #8A8A8A           | #939393           | ButtonText                |
| 禁用文字            | #9B9B9B           | #9D9D9D           | GrayText                  |
| 键盘焦点            | #1A1A1A           | #FFFFFF           | CanvasText                |

- token 是完整 CSS 颜色：使用 `var(--foreground)`，不能再包在 `hsl()` 内。透明度使用 Tailwind 的 `/opacity` 或 `color-mix()`。
- 新用户默认跟随系统；保留已保存的浅色、深色和跟随系统选择。启动页在 React 加载前应用相同模式。
- `forced-colors: active` 优先使用用户选定的 Windows 对比色，不提供固定黑黄配色冒充系统主题。参见 [Microsoft 对比度主题指南](https://learn.microsoft.com/en-us/windows/apps/design/accessibility/high-contrast-themes)。
- 高对比度关闭 Mica，选中态保留边框/勾选/下划线，焦点使用真实 outline；禁用状态使用 GrayText，不能仅降低透明度。
- 普通按钮、输入框、选中控件、状态提示分别使用 control、primary、success/warning/destructive 语义，不能用 foreground 代替强调色。
- 图表系列使用 chart token，并通过标签、线型或表格提供颜色以外的识别方式。CodeMirror 背景、文字、光标和选区跟随主题。
- 文档搜索与命中叠加层使用 `--highlight-fill`、`--highlight-border`、`--highlight-current`；高对比度下填充透明、边框取 `Highlight`，不使用固定黄色。
- 图像像素、PDF 页面、颜色样本和导出作品属于用户内容，不随 UI 主题重新着色；图像处理参数与算法不受主题影响。

---

## 4. 间距与圆角

- **间距**：4px 基准 — 4、8、12、16、24、32、40、64、96px；组内 8px、组间 16px、区块间 32–40px。
- **圆角**：日常控件 4px（`--radius: 0.25rem`）；菜单/弹层 8px（`rounded-xl`）；药丸/头像 9999px。
- **布局**：工作区使用可用宽度，长表单保留阅读宽度；页边距 12–16px。

### 4.1 动效与交互（Fluent）

- 微交互 120ms，页面切换 180ms，面板过渡 240ms；统一使用 `cubic-bezier(0.1,0.9,0.2,1)` 减速曲线。
- 页面路由统一执行 4px 的短位移；`PageShell` 和 `ToolPageHead` 不再重复叠加进入动画。
- 列表保留 `StaggerList`，间隔 15ms，总等待上限 120ms；长列表不会延迟尾部内容出现。
- `.interactive-card` 和 `.press-feedback` 通过填充、边框和文字状态反馈，保持点击目标位置与尺寸稳定。
- 可操作控件热区至少 32px；紧凑动作使用项目 `sm` 规格，常规与图标按钮保留 36px 共享规格。不得用更小尺寸覆盖按钮基线来挤压密度；需要压缩时先调整信息层级或容器滚动。
- Switch 与导航指示使用短过渡，不使用回弹、卡片上浮或整按钮缩放。
- React 动效通过 `useWindowsReducedMotion` 同时尊重浏览器偏好与原生 Windows 动画设置；CSS 动效同步回退。
- 进度旋转与用户主动操作的画布缩放属于功能行为，按各自语义处理。

---

## 5. 阴影与焦点

- **卡片**：默认无阴影，以中性填充与细边框分层；需要抬升时使用 `--shadow-raised`
- **弹出层**：`--shadow-popover`
- **对话框**：`--shadow-modal`
- **焦点环**：2px 对比色 outline + 2px 间隔（`.focus-windows`）；高对比度不能只用 box-shadow
- **SVG 交互图形**：自定义图表/关系图中的可键盘操作形状使用 `.fluent-svg-control`；聚焦时以系统焦点色描边，强制颜色下使用 `Highlight`，不能用 `outline-none` 隐藏焦点而不提供替代反馈。可切换的节点同时暴露 `aria-pressed`。

---

## 6. 组件模式

### 6.1 设置分组（SettingsSection）

用于「通用设置」「MCP 基础」等成组配置：

- 容器：中性 `card` 表面、1px 语义边框和 8px 圆角。
- 标题与内容统一 16px 内边距；必要的底部状态区使用轻量分隔。
- 标题使用 Windows 正文字体与半粗体；等宽字体仅用于代码、路径和数值。

### 6.2 选项行（Option Row）

- 细边框 + 6px 圆角；选中时使用 `primary` 边框或指示线，背景使用选中态语义色。

### 6.3 端口 / 数值输入

- 宽度至少 `6.5ch`；mono + `tabular-nums`。
- 焦点用 `:focus-within` + `.focus-windows`。
- 滑块配对的数值输入保留编辑草稿；Enter 提交后保持当前输入焦点，Tab 按正常顺序移动。空白或无效草稿提交时恢复当前已生效值，不隐式提交为零；有效提交按字段边界与步长钳制。
- 数值框和滑块的边界复用该参数的统一限制，并与验证及文件导入保持一致；不以预览尺寸上限缩小实际输出范围。
- 数值提交导致当前控件临时禁用时，处理完成后恢复发起控件的焦点；用户已移到其他控件、原入口已移除或处于不可交互区域时，取消恢复。

### 6.4 Tab

- 底边线或 muted 底栏；激活态使用 primary，保留选中指示线。
- 页面级 Tab 放在 `ToolPageHead` 下方、当前内容上方；配置管理并入功能页原有 Tab，不另加一层页顶导航。嵌入内容不重复套 `PageShell`。
- Tab 栏限制在内容宽度内，空间不足时换行；内容区允许收缩，避免新增 Tab 造成横向溢出。以 2560×1600 屏幕的最大化工作区为默认设计目标，并保留最小 500×480 窗口回退；断点按 DPI 缩放后的可用 CSS 宽度生效，长表单保留可见的保存入口。
- 公共 `PageShell` 默认占满可用宽度。工作台优先使用资源/参数与结果并列布局，预览随可用高度扩展；可调整的双栏使用 `WorkbenchSplit`，保持数据共享、定位和回放入口。窄窗口恢复上下排列。
- 分析仪表板按内容容器宽度增加信息列，不能仅拉宽单张图表。Embedding 分析区达到 76rem 时将投影与阈值概览并排；图表网格按每列至少 28rem 自动排列。卡片内参数按卡片容器宽度换行，不沿用窗口断点，避免宽屏分栏后控件拥挤。
- 全站共用 `responsive-cards`（18rem）、`responsive-panels`（28rem）、`responsive-fields`（14rem）、`responsive-metrics`（10rem）四类最小列宽，按实际容器宽度自动换列。跨行字段使用 `col-span-full`，避免自动列数下产生隐式列。`PageShell` 提供 `@container/page`；固定侧栏使用命名容器断点，局部弹窗与表单使用自己的容器。A/B 对齐、步骤条、键值表保留语义列，不强行增加列数。
- `WorkbenchSplit` 的 `data-layout` 标明实际横排/纵排状态；面板独立滚动只能在实际横排且窗口高度足够时启用。设置长表单仍保留阅读宽度限制，列表与卡片利用更宽空间，不能单纯把所有输入框拉满超宽屏。
- 紧凑工作台采用短标题行、集中筛选条、横向摘要和同屏相关面板，参考 `minipopstyle/agent-workbench` 的 Sessions 页面组织方式，保留本项目 Mica/Fluent 主题。默认主标题20px、页面内边距12–16px、卡片内边距16px、常规按钮及输入框36px高；正文与系统文字缩放保持原有可读性。
- 同一任务、同一输入数据的相关Tab优先合并为同屏区域；昂贵查询和低频证据按需展开。Embedding模型管理与建库同屏；轨迹采用总览与诊断、执行轨迹、原始事件三个工作区；环境诊断的问题与工具状态同屏，软件源预设与个人库同屏。合并必须保留旧入口兼容、共享选择和草稿，不因挂载隐藏面板自动执行推理或加载额外私有数据。
- 初次启动以及旧版窗口状态首次升级时默认最大化；之后继续记忆用户的窗口尺寸和最大化选择。恢复窗口尺寸受当前显示器工作区约束。
- 路由 Tab 使用手动激活，方向键只移动焦点，Enter/Space 或点击切换；保留配置直达链接、前进后退及未保存提醒。

### 6.5 提示类文本（标题 + ?）

- 页面说明使用 `ToolPageHead` 的 `help` 属性；标题旁的问号按钮在悬停和键盘聚焦时显示共享 Tooltip。风险、错误和操作前提保留在页面中。

### 6.6 下拉选择与命令菜单

- 普通单选统一使用 `Select`（UI SDK Select 行为适配层）；现有 `NativeSelect` 是兼容入口，保留原生 form value / change 契约，单选的可见弹层复用同一 Fluent 弹层。多选 / listbox 保留原生 `<select>` 语义；页面不要直接新增浏览器 `<select>` 下拉框。
- 触发器默认 36px 高，保留紧凑页面尺寸；弹层 8px 圆角、4px 内边距，菜单项至少 32px 高。选中项使用中性底色、系统强调色短竖线与勾选标记，悬停与键盘焦点独立反馈。
- 弹层及子菜单使用浏览器 top layer，内容仍在原 DOM 位置，避免面板裁切，并根据可用视口翻转位置。长列表限制高度并提供滚动控制；长选项可换行，触发器保持单行截断。
- top layer 内容仍受原父级选择器影响：容器的 `> *`、`space-y-*`、`divide-y`、`*:` 会命中打开的浮层。含浮层的容器改用 `> :not([popover])`，或把内容渲染到 `container`。浮层内事件沿原 DOM 冒泡，包住浮层的卡片、表格行和链接需回归点击处理；关闭动画使用 `data-starting-style` / `data-ending-style`。
- `PopoverContent` 默认保留 16px 视口边距，宽度与高度限制在当前可用空间内；内容过长时内部滚动，Tab 仍访问原控件，Escape 返回入口。动态验证错误应滚入可见区域并关联对应输入，保留输入焦点，不能只依赖离屏提示。
- 保留空值选项、禁用项、分组、方向键、Home/End、输入定位、Esc 关闭与焦点恢复。高对比度使用系统色，材质规则沿用 §9。
- 这里提供 WebView 内的 Fluent 风格控件，不声称是 WinUI 原生 ComboBox。`multiple` 或 `size > 1` 的原生列表框保留自身语义。

### 6.7 分析结果列表

- 按任务选择排序、筛选、分页或截断；仅展示部分结果时，直接显示当前项数、总项数及导出范围。固定排序标明依据，参数与结果列注明像素等单位；特殊值（如 0 表示不限制）放在对应字段说明中。
- 独立限高或横向滚动的结果区使用具名 `TableScrollRegion` 与 Windows 焦点样式，支持键盘浏览；表格提供明确的列标题和行标题。结果已经由页面完整滚动展示时，按实际溢出决定是否增加独立滚动区。
- 同一张表由一个容器承担滚动；使用外层 `TableScrollRegion` 时，配合 `Table unwrapped` 去除默认的第二层滚动容器。名称说明当前任务或数据范围，空结果不增加无效 Tab 停靠点；行操作继续使用按钮、下拉框等既有控件，独立滚动和语义补齐不改变排序、筛选、分页或选择契约。
- 清除输入后，结果计数、预览、表格与结果导出可用状态同步重置；空态不保留旧结果摘要。
- 视觉工作台内叠放预览与列表时，使用共享 `visual-result-stack` 规则保留各卡片的内容高度，并由结果面板滚动；不能把预览卡片压缩到其画布最小高度以下。
- 列表与详情按页面容器宽度切换并列或上下布局。上下布局中，用户主动打开预览后聚焦具名详情区并将其滚入视口，提供返回原预览入口的操作；并列布局保留入口焦点。排队的定位不能抢走已转移的用户焦点，原入口失效或禁用时返回具名结果区。
- 素材预览集合的方向键按实际显示位置移动焦点，Home/End 到当前页首末可用预览入口；跳过隐藏和禁用项。焦点移动不改变预览或勾选，Space/Enter 负责激活；保留普通 Tab 顺序及独立复选框行为，不为此添加缺少完整交互契约的 ARIA grid。
- 取消异步检索后，保留结果对应的已完成查询和筛选上下文，分页沿用该上下文；输入草稿可保留。隐藏页面时同步退出忙碌态，已取消请求的迟到结果不能覆盖新查询。
- 有序项的上移/下移操作保留该项的操作焦点；到达边界使当前移动按钮禁用时，转向该项仍可用的控制，并保持其可见。排队的焦点恢复在用户已转移焦点、项已移除或区域已进入忙碌禁用态后停止。
- 分页或图片队列到达首末项使发起按钮禁用时，聚焦同组仍可用的导航按钮；保留原有顺序、边界与忙碌限制。异步翻页须等待忙碌结束，中间页恢复发起按钮，首末页使用同组可用按钮；用户已转移焦点、入口移除或面板隐藏/inert 后取消恢复。文档预览的最小高度应允许短桌面窗口容纳页码与画布，有内容时提供具名的键盘预览区域。

### 6.8 按钮与原生控件

- 动作一律用项目 `Button`：链接式动作用 `variant="link"` 加 `size="bare"`，图标按钮用 `size="icon"` 并给出可访问名称。不要手写 `bg-primary`、`hover:underline` 这类变体已经覆盖的样式。
- 原生 `<button>` 只保留在四类位置：窗口 chrome（标题栏、窗口按钮，命中区与原生边框绑定）、列表行或网格项（整行可点、需要自持布局）、浮层与 `RadioGroup` 等 part 渲染回调里的触发器、SVG 图形控件与拖动把手。其余位置一律走 `Button`。
- 原生 `<input type="checkbox"|"radio">` 与文本框由 ESLint 的 `no-restricted-syntax` 拦截；`range`、`color`、隐藏文件输入等专用控件按 §4 的例外保留。按钮这一侧目前靠评审约束，新增原生按钮时在该处说明属于上面哪一类。

---

## 7. 避免（Don'ts）

- 不用 Inter、Roboto、Outfit 等字体替换 Windows 主字体栈。
- 不使用装饰性渐变；强调色只用于主要操作、选中指示和必要的信息编码。
- 不用无目的的装饰性动效（纯 fade、全页同时入场）；可点击元素的状态反馈见 §4.1。
- 不硬编码页面黑白底或 Tailwind 固定状态色；复用语义 token。
- 状态不只靠颜色 — 配合图标或文字。

---

## 8. 实现入口

- **样式**：`src/styles/windows-theme.css`（Windows token）；`src/index.css`（`.focus-windows`、`.interactive-card`、`.press-feedback`、材质与高对比度适配）。
- **动效**：`src/lib/motion-tokens.ts`、`src/components/layout/motion.tsx`。
- **UI 组件**：`src/components/ui/*`（UI SDK 行为适配层 + Windows 语义变体）。

---

## 9. 平台范围（Windows Only）

本桌面端**仅官方支持 Windows 10/11**，不承诺 macOS / Linux 桌面体验。

| 维度              | 约定                                                                                                                                                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **构建产物**      | `tauri.conf.json` → `bundle.targets`: `nsis`、`msi`                                                                                                                                                                                 |
| **窗口 chrome**   | `decorations: false` + `TitleBar`；原生最大化命中区支持 Snap，Alt+Space / 标题栏右键打开系统菜单。尺寸为 32px 标题栏、46px 窗口按钮，修改时同步 Rust 命中区。                                                                       |
| **贴靠与恢复**    | 最小尺寸 500×480；960px 以下折叠应用侧栏。窗口几何信息独立保存在 `window-state.json`，恢复时按显示器工作区和 DPI 修正。                                                                                                             |
| **滚动条**        | WebView2 使用 `fluentOverlay`，项目滚动区跟随系统自动隐藏偏好；旧运行时使用自身可用样式。                                                                                                                                           |
| **窗口材质**      | Windows 11 22H2+ 使用原生 Mica；`MicaBackdrop` 同步应用明暗主题，成功后才开放标题栏、侧栏及内容层材质。内容层透出轻量材质，卡片和读写表面保留独立底色。Windows 10 / Windows 11 21H2、关闭透明效果、高对比度或调用失败使用实色背景。 |
| **凭据**          | Windows Credential Manager（`src-tauri/src/secrets/`）                                                                                                                                                                              |
| **PATH / 注册表** | 用户 PATH 治理、网络 profile 等假定 Win32 API                                                                                                                                                                                       |
| **非 Windows**    | Rust 中部分命令为 stub；**不**为其它平台设计 UI 或窗口控件                                                                                                                                                                          |

前端与文档涉及平台时默认写「Windows」；勿为 macOS traffic lights 等增加分支，除非产品范围变更。

Mica 由 `src-tauri/src/window_backdrop.rs` 调用 DWM 的公开 `DWMWA_SYSTEMBACKDROP_TYPE`。主窗口保持 `transparent: true` 与透明 WebView 背景；页面默认实色，只有 `html[data-window-backdrop="mica"]` 才透出原生材质；内容层使用 `--content-layer`，读写表面使用不透明 `--card`/`--background`。启动遮罩仍为实色。原生窗口消息监听系统设置、主题、强调色与节电变化；聚焦和恢复可见时也重新检查。高对比度、关闭透明效果和节电模式同步关闭 Mica 与 Web 模糊。材质可见程度由系统设置和壁纸决定。

下拉选择、弹出菜单（含子菜单）、Popover 与 Tooltip 统一使用 `.windows-flyout`：24px 背景模糊、86% 主题色遮罩、细描边和顶部微高光。这是 WebView 内的 Acrylic 风格毛玻璃，模糊应用内容；并非 WinUI `AcrylicBrush` 或桌面背景 Acrylic。它复用原生 Mica 可用标记，并要求浏览器支持模糊且没有请求减少透明效果。高对比度、关闭系统透明效果、节电模式、Mica 不可用或浏览器不支持时使用实色。主面板持久卡片与普通控件使用半透明填充，不额外叠加模糊；代码编辑器与模态对话框保持实色。材质不可用时全部回退为原有中性实色。

材质分工参考 [Microsoft Acrylic 指南](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)：临时浮层适合 Acrylic，持久窗口基底使用 Mica。原生 Acrylic 的窗口级限制：Mica 由 DWM 在 Windows 11 22H2+ 提供，不自绘窗口背景，也不在业务页面叠加 CSS 毛玻璃。浮层进入 top layer 后 DOM 位置不变，CSS 变量与 `.windows-flyout` 仍按原树继承，forced-colors 与材质回退继续生效。

窗口外框由 DWM 统一处理：Windows 11 设置圆角与非客户区渲染；浅色/深色使用对应语义边框，高对比度使用系统默认边框。Windows 10 或 DWM 拒绝属性时由系统默认窗口帧回退，不额外绘制不一致的 CSS 外框。

### 9.1 内容安全策略（CSP）

| 环境     | 配置                            | 说明                                                                                                                                          |
| -------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **开发** | `src-tauri/tauri.dev.conf.json` | 允许 Vite localhost、`unsafe-eval`（HMR）                                                                                                     |
| **生产** | `src-tauri/tauri.conf.json`     | 无 localhost；`script-src` 仅 `self` + `wasm-unsafe-eval`（PDF.js）；`connect-src` 保留 `https:`（页面自动化 LLM）与 Tauri `ipc`/`asset` 协议 |

本地开发请用 `npm run tauri:dev`，不要用未合并 dev CSP 的配置启动。

UI SDK 在组件挂载时注入少量行为 CSS（关闭浮层隐藏、backdrop、浏览器 popover 边框复位），并可能写入元素 `style` 属性。当前生产 CSP 的 `style-src 'self' 'unsafe-inline'` 允许这种做法；若将来收紧，不能只删 `unsafe-inline`，需按 UI SDK 文档在 `<head>` 提供 `<meta property="csp-nonce" nonce="…">`，并确认 `style-src-attr` 允许 SDK 写入的内联样式（若走服务端渲染，该指令需保留 `'unsafe-inline'`），或走不依赖 nonce 的 constructed stylesheet 路径。`@ui-sdk/core/layer.css` 是静态 CSS，不依赖运行时注入；不要引入 `@ui-sdk/core/web.css`。

## 10. 文案

- 只保留输入格式、适用条件、操作后果和陌生概念；复述标题/按钮、功能枚举、内部实现与宣传语直接删除。
- 可选补充放对应标题/控件旁的 `HelpTooltip` 或 `ToolPageHead.help`；问号使用有含义的标签，支持 Hover 与键盘聚焦，不嵌入按钮、链接或表单 label。
- 错误、任务状态、数据截断/范围变化、覆盖/删除/外传等后果就地显示；长篇规范与多步骤说明用 `details`；`lead` / `note` 不作默认装饰。
- 文件导入统一用 `FileDropzone`（ESLint 强制）：按钮打开选择器，虚线区域接受拖拽，两条路径共享类型、数量校验与业务回调；路径型原生附件不得把浏览器文件名当磁盘路径。
