# 前端设计规范（Design Spec）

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
- 标题栏、首页和设置导航使用 `WindowsGlyph`（Segoe Fluent Icons / Segoe MDL2 Assets）；工具领域图标保留 Lucide，避免无对应符号时错用系统字形。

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
- Switch 与导航指示使用短过渡，不使用回弹、卡片上浮或整按钮缩放。
- React 动效通过 `useWindowsReducedMotion` 同时尊重浏览器偏好与原生 Windows 动画设置；CSS 动效同步回退。
- 进度旋转与用户主动操作的画布缩放属于功能行为，按各自语义处理。

---

## 5. 阴影与焦点

- **卡片**：默认无阴影，以中性填充与细边框分层；需要抬升时使用 `--shadow-raised`
- **弹出层**：`--shadow-popover`
- **对话框**：`--shadow-modal`
- **焦点环**：2px 对比色 outline + 2px 间隔（`.focus-windows`）；高对比度不能只用 box-shadow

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

- 普通单选统一使用 `Select`；现有 `NativeSelect` 是兼容入口，展开时复用同一 Fluent 弹层，保留原生表单值和 change 事件。页面不要直接新增浏览器 `<select>` 下拉框。
- 触发器默认 36px 高，保留紧凑页面尺寸；弹层 8px 圆角、4px 内边距，菜单项至少 32px 高。选中项使用中性底色、系统强调色短竖线与勾选标记，悬停与键盘焦点独立反馈。
- 弹层及子菜单通过 Portal 避免面板裁切，并根据可用视口翻转位置。长列表限制高度并提供滚动控制；长选项可换行，触发器保持单行截断。
- 保留空值选项、禁用项、分组、方向键、Home/End、输入定位、Esc 关闭与焦点恢复。高对比度使用系统色，材质规则沿用 §9。
- 这里提供 WebView 内的 Fluent 风格控件，不声称是 WinUI 原生 ComboBox。`multiple` 或 `size > 1` 的原生列表框保留自身语义。

---

## 7. 避免（Don'ts）

- 不用 Inter、Roboto、Outfit 等字体替换 Windows 主字体栈。
- 不使用装饰性渐变；强调色只用于主要操作、选中指示和必要的信息编码。
- 不用无目的的装饰性动效（纯 fade、全页同时入场）；可点击元素的状态反馈见 §4.1。
- 不硬编码页面黑白底或 Tailwind 固定状态色；复用语义 token。
- 状态不只靠颜色 — 配合图标或文字。

---

## 8. 与现有实现对应

- **样式入口**：`src/styles/windows-theme.css`（Windows token）；`src/index.css`（`.focus-windows`、`.interactive-card`、`.press-feedback`、材质与高对比度适配）。
- **动效**：`src/lib/motion-tokens.ts`、`src/components/layout/motion.tsx`。
- **UI 组件**：`src/components/ui/*`（Radix/shadcn + Windows 语义变体）。
- **可访问性**：见 [ui-design.md](./ui-design.md)。

新增或改版页面时，优先复用上述 token 与组件变体。

---

## 9. 平台范围（Windows Only）

本桌面端**仅官方支持 Windows 10/11**，不承诺 macOS / Linux 桌面体验。

| 维度              | 约定                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **构建产物**      | `tauri.conf.json` → `bundle.targets`: `nsis`、`msi`                                                                                                                                                           |
| **窗口 chrome**   | `decorations: false` + `TitleBar`；原生最大化命中区支持 Snap，Alt+Space / 标题栏右键打开系统菜单。尺寸为 32px 标题栏、46px 窗口按钮，修改时同步 Rust 命中区。                                                 |
| **贴靠与恢复**    | 最小尺寸 500×480；960px 以下折叠应用侧栏。窗口几何信息独立保存在 `window-state.json`，恢复时按显示器工作区和 DPI 修正。                                                                                       |
| **滚动条**        | WebView2 使用 `fluentOverlay`，Radix 滚动条跟随系统自动隐藏偏好；旧运行时使用自身可用样式。                                                                                                                   |
| **窗口材质**      | Windows 11 22H2+ 使用原生 Mica；`MicaBackdrop` 同步应用明暗主题，成功后才开放标题栏、侧栏及内容层材质。内容层透出轻量材质，卡片和读写表面保留独立底色。Windows 10 / Windows 11 21H2、关闭透明效果、高对比度或调用失败使用实色背景。 |
| **凭据**          | Windows Credential Manager（`src-tauri/src/secrets/`）                                                                                                                                                        |
| **PATH / 注册表** | 用户 PATH 治理、网络 profile 等假定 Win32 API                                                                                                                                                                 |
| **非 Windows**    | Rust 中部分命令为 stub；**不**为其它平台设计 UI 或窗口控件                                                                                                                                                    |

前端与文档涉及平台时默认写「Windows」；勿为 macOS traffic lights 等增加分支，除非产品范围变更。

Mica 由 `src-tauri/src/window_backdrop.rs` 调用 DWM 的公开 `DWMWA_SYSTEMBACKDROP_TYPE`。主窗口保持 `transparent: true` 与透明 WebView 背景；页面默认实色，只有 `html[data-window-backdrop="mica"]` 才透出原生材质；内容层使用 `--content-layer`，读写表面使用不透明 `--card`/`--background`。启动遮罩仍为实色。原生窗口消息监听系统设置、主题、强调色与节电变化；聚焦和恢复可见时也重新检查。高对比度、关闭透明效果和节电模式同步关闭 Mica 与 Web 模糊。材质可见程度由系统设置和壁纸决定。

下拉选择、弹出菜单（含子菜单）、Popover 与 Tooltip 统一使用 `.windows-flyout`：24px 背景模糊、86% 主题色遮罩、细描边和顶部微高光。这是 WebView 内的 Acrylic 风格毛玻璃，模糊应用内容；并非 WinUI `AcrylicBrush` 或桌面背景 Acrylic。它复用原生 Mica 可用标记，并要求浏览器支持模糊且没有请求减少透明效果。高对比度、关闭系统透明效果、节电模式、Mica 不可用或浏览器不支持时使用实色。主面板持久卡片与普通控件使用半透明填充，不额外叠加模糊；代码编辑器与模态对话框保持实色。材质不可用时全部回退为原有中性实色。

材质分工参考 [Microsoft Acrylic 指南](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)：临时浮层适合 Acrylic，持久窗口基底使用 Mica。后续原生化建议与验收标准见 [Windows 原生体验路线图](./windows-native-roadmap.md)。

### 9.1 内容安全策略（CSP）

| 环境     | 配置                            | 说明                                                                                                                                          |
| -------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **开发** | `src-tauri/tauri.dev.conf.json` | 允许 Vite localhost、`unsafe-eval`（HMR）                                                                                                     |
| **生产** | `src-tauri/tauri.conf.json`     | 无 localhost；`script-src` 仅 `self` + `wasm-unsafe-eval`（PDF.js）；`connect-src` 保留 `https:`（页面自动化 LLM）与 Tauri `ipc`/`asset` 协议 |

本地开发请用 `npm run tauri:dev`，不要用未合并 dev CSP 的配置启动。

# 文案与文件导入约定

说明不是每个区域的必备元素。仅保留输入格式、适用条件、操作后果和陌生概念；重复标题/按钮、功能枚举、内部实现与宣传文字直接删除。评审时先判断信息是否影响用户操作，再决定展示位置。

| 信息                           | 展示方式                      | 示例                                               |
| ------------------------------ | ----------------------------- | -------------------------------------------------- |
| 可选格式、概念、计算口径       | 对应标题/控件旁 `HelpTooltip` | JSON 数组格式、正则标志语义、相似度含义            |
| 关键后果、错误、当前状态       | 就地可见，不藏进问号          | 覆盖配置、输入已变化、截断、导出含原文             |
| 长篇规范、指标定义、多步骤内容 | `details` 或专门文档          | BLEU / ROUGE 指标与执行口径                        |
| 标题/按钮已表达的内容          | 删除                          | “点击选择文件”“支持启停、重启与详情查看”等重复介绍 |

`ToolPageHead.help` 承载必要的页面级补充说明；`lead` / `note` 只用于必须直接呈现的内容。问号不能放在另一个按钮、链接或表单 label 内；提供明确名称，保留 Hover 和键盘聚焦能力。

文件导入使用 `src/components/ui/file-dropzone.tsx`，由项目 shadcn `Button` 与 `Input` 组成，不新增上传库。按钮负责打开选择器，虚线区域接受拖拽；两条路径使用相同的类型、数量校验与业务回调。支持忙碌禁用、同文件重选、内联格式错误和文件名换行。业务模块保留容量限制、解析错误和 Tauri 路径授权，不以文件名代替真实路径。仅能使用原生路径的入口，在未实现可靠拖拽授权前保留真实的原生选择按钮。

NLP 数据集操作使用三步工作区：准备数据与 8 条实际记录预览 → 选择分析 → 计算与结果。页面不重复显示侧栏已有的纯跳转入口，不提供内置示例或预填演示文本。模型与可视化切换复用 `LabModeTabs`，与视觉实验室使用同一选择态。单样本文本对比采用左侧上下排列 A/B 输入、右侧操作和结果，结果区独立滚动。少量输入页保证主操作在首屏；长表与图在明确容器内滚动，不把全页压缩为小字。

Windows 主窗口配置 `dragDropEnabled: false`，使用 HTML5 File 内容导入；原生选择器继续按既有权限流程读写路径。PDF 与 Base64 不再注册绕过区域校验的全窗口路径拖拽监听。


## Fluent P0 / P1 收口

- `Card` 提供 `fluent-card`；内嵌卡片采用 `--surface-inset`，避免半透明亮色反复叠加。固定工具栏、表头和保存栏使用 `fluent-toolbar` / `--surface-toolbar` 实色表面，滚动内容不会透出干扰阅读。
- 系统透明度、节电、高对比度以及 `prefers-reduced-transparency` 都参与材质回退。只在 `windows-flyout` 统一入口使用受控模糊，业务页面不自行添加 backdrop blur。
- 简单选择统一使用 `NativeSelect`，保留原生 select 的键盘和表单事件；复杂列表继续使用 Radix Select。页面不得直接添加裸 select。
- 导航图标使用 Button 的 `tooltip` 属性，保留明确 aria-label；提示支持悬停与键盘聚焦，不再叠加浏览器 title 提示。
- 外观与功能开关使用 `SettingsRow`；启动和 MCP 表单复用相同 settings-row 布局，标签在左、控件在右。标签与控件关联，容器不包裹可嵌套交互按钮；功能可见性不再依赖整张 div 卡片的鼠标点击。
- 文本域默认不显示浏览器 resize 手柄；维持有界输入区和现有 WorkbenchSplit。系统自动隐藏滚动条使用细轨道，始终显示偏好保留宽轨道；Radix 轨道保留 12px 命中范围，悬停扩大滑块。
