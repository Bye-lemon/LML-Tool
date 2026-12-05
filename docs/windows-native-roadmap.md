# Windows 原生体验路线图

基于 Tauri 2 + React 19 + WebView2 的现有架构，2026-09-06 已完成 P0–P2 的代码接入并恢复统一验收。前端完整回归、Rust 库与 CLI 集成测试、独立 GUI 构建、代表性浏览器检查均已通过；原生 Mica、明暗切换、系统菜单、最大化、热协议与中文空格路径 PDF 也取得实际证据。Snap 与显式请求冷启动已修复，仍待新二进制交互复验；安装升级和多屏等项目尚未通过，详见 [统一验收记录](./windows-native-acceptance.md)。此文档的“已接入”不代表全部实机与安装升级验收通过。

## 交付范围

2026-09-07 补充：首次启动默认尺寸已调整为 1600×1000 逻辑像素，按显示器工作区收敛；历史窗口状态继续优先恢复。新增的键盘、标题栏、状态恢复和 Shell 集成提案见 [原生体验补充审查](./windows-native-followups.md)。这次源码调整尚未重新打包，先前验收包仍对应 2026-09-06 的构建。

| 优先级 | 改进                     | 已接入的行为                                                                                                                                                         | 统一验收重点                                                                                     |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| P0     | 标题栏与 Snap            | 最大化按钮覆盖原生 `HTMAXBUTTON` 命中区；同步 HTML 悬停/按下状态。Alt+Space、标题栏右键、标题栏焦点下 Shift+F10 打开系统菜单                                         | Windows 11 Snap 悬停与 Win+Z、双击/拖动还原、100/150/200% DPI、跨屏；托盘隐藏后恢复              |
| P0     | 贴靠与窄窗口             | 最小尺寸降为 500×480；960px 以下应用侧栏自动折叠，设置导航切换抽屉；工具栏/选项卡换行，图像生成侧栏堆叠，弹窗受视口约束                                              | 500/800/960px 各业务页面的主操作；长表局部滚动；高度 480px；系统文字放大                         |
| P1     | 字体与图标               | Segoe UI Variable / Segoe UI / Microsoft YaHei UI 字体栈；代码保留 Cascadia / Consolas 等宽回退。标题栏、首页和设置导航使用 Segoe Fluent Icons                       | 中文字重、字符覆盖、文字截断和表单高度；Windows 10 字形回退                                      |
| P1     | 强调色与系统偏好         | 默认跟随系统强调色，设置保留固定蓝色；派生可读的前景、悬停、按下和选区色。监听主题、透明度、对比度、节电、动效、滚动条和文字缩放偏好                                 | 切换不重启；高对比度恢复系统色；节电或关闭透明时 Mica 和 Web 模糊同时退回实色                    |
| P1     | Fluent 滚动条            | WebView2 `fluentOverlay`；Radix 滚动条同步系统自动隐藏/始终显示偏好                                                                                                  | 鼠标/触控板与横向滚动；旧 WebView2 回退；高对比度                                                |
| P1     | 窗口恢复                 | 用户目录独立保存位置、尺寸、最大化状态；恢复时限制在有效显示器工作区，并按 DPI 换算尺寸；唤起时取消最小化                                                            | 拔掉外接屏、改变 DPI、最大化后重启、接近工作区边缘、关闭至托盘                                   |
| P1     | 任务栏、通知与 Jump List | 多任务进度汇总（确定/不确定/暂停/错误）；接入图像生成、扫描效果导出、NLP 基准任务和更新下载。后台完成通知通过协议定位工具；Jump List 加入应用内固定/最近工具         | 并发、取消、错误与卸载组件时清理；前台不重复通知；安装后通知点击、工具启动、Jump List 名称和图标 |
| P1     | 键盘与辅助技术           | 首页打开与固定按钮改为同级控件；键盘可见固定入口；跳到主内容、路由状态播报、键盘导航后主区聚焦；保留 Radix 菜单/弹窗焦点管理                                         | Tab/方向键/Escape、关闭后焦点返回、Narrator 名称和阅读顺序；避免焦点抢夺；文本缩放               |
| P2     | Explorer 与深链接        | NSIS/MSI 声明 PDF 关联及 `lml-tool://open/...` 协议；冷启动与单实例打开 PDF，复用路径授权和 64 MB 限制；原生路径附件可在 Explorer 中定位                             | 打开方式、空格/中文路径、错误文件、冷/热启动、协议输入过滤；安装/卸载后的关联状态                |
| P2     | 分发与更新               | 通用设置接入官方 Tauri updater：检查、说明、确认安装、进度及错误重试；安装前校验更新签名。CI 准备 Authenticode 证书与更新签名，生成安装器/更新清单并上传草稿 Release | 配置凭据后在已安装版验证升级、断网、损坏签名和失败恢复；配置保留；审核草稿后手动发布             |

## 配色与材质基础

- 明暗主题采用 Windows 语义 token；默认跟随系统并保留用户选择。
- 高对比度使用 `Canvas`、`CanvasText`、`Highlight`、`HighlightText`、`GrayText` 等系统颜色；差异文本保留下划线/删除线，图表使用线型辅助区分。
- 窗口基底采用原生 DWM Mica；临时浮层采用 WebView 内 Acrylic 风格毛玻璃。正文、编辑器和模态对话框为实色。
- Mica 需要 Windows 11 22H2+；不可用或系统要求减少透明时使用实色。Web 模糊处理的是应用内部内容，不能等同于 WinUI `AcrylicBrush`。

## 实施入口

- 窗口层：`src-tauri/src/window_chrome.rs`、`window_state.rs`、`windows_preferences.rs`、`window_backdrop.rs`。
- 前端外壳：`TitleBar`、`MicaBackdrop`、`RouteAccessibility`；偏好和任务栏状态集中在 `windows-appearance.ts`、`desktop-tasks.ts`。
- 桌面入口：`desktop_integration.rs`、`startup_nav.rs`、`windows_jump_list.rs`、NSIS/WiX 安装配置。
- 更新与发布：`app_updates.rs`、`AppUpdateSection.tsx`、`scripts/prepare-windows-release.ps1`；凭据和验收步骤见 [Windows 安装与更新](./windows-release.md)。
- 窗口帧与崩溃证据：`window_backdrop.rs` 同时设置 DWM 圆角、边框和非客户区渲染；`crash.rs` 写入 panic 文本日志与 Windows MiniDump，失败报告目录可在设置 → 诊断 → 崩溃报告打开。

## 验收边界

本轮追加审查修正了协议拆参边界、取消卸载提前清理入口、MSI 协议注册范围、任务栏连续进度刷新、退出时窗口状态落盘、跨 DPI 恢复顺序、PDF 迟到加载覆盖及检查更新失败后残留旧安装按钮的问题。PDF 注释栏在窄窗口上下堆叠，缩放按钮补充可访问名称。

标题栏拖动区改用 `data-tauri-drag-region="deep"`，使标题文字也属于拖动子树，并移除与 Tauri 2.11.2 内建双击最大化重复的 React 回调。此项依据本机锁定 SDK 的拖动脚本修正，最新前端已嵌入最终 debug 和 release 桌面构建；待确认符合用户要求的原生 UI 测试方式后，复验文字区域拖动、双击最大化及还原。

统一验收已完成前端全库 typecheck、lint、format、build 和 coverage；751 个原有用例均有通过证据，PDF 注释兼容修复另外通过定向回归。最后一次 Rust 测试为 184 项库测试加 4 项 CLI 集成测试，共 188 通过、0 失败；3 项依赖外部服务或运行时的测试保留忽略。Snap 修复后 fmt 与 clippy 通过。包含 Snap、冷启动及标题栏拖动修复的独立 `tauri/custom-protocol` debug 构建耗时 52.47 秒；离线 release 首次构建 22 分 06 秒、最新前端增量构建 5 分 14 秒均通过。两种二进制均已记录 TitleBar、dist、Rust 源文件及产物哈希，前端快照匹配；release PE 子系统确认为 2（Windows GUI）。

隔离浏览器使用明确的 IPC fixture 加载完整设置控件，并验证实际路由和页面专属内容。首页、通用设置、NLP 对比、PDF 的 36 组主题/宽度检查，以及载入实际 PDF 的 9 组检查均通过。Home 在低高度窗口被压缩至 18px 的问题已修复为 40px；设置目录抽屉已验证打开聚焦、Tab 约束及 Escape 返回；PDF 注释当前字段与旧结构读取均已验证。

原生桌面已验证工作区独立 exe 启动、Home 选中行、标题栏右键系统菜单、最大化和窄窗口布局；真实设置页加载，未配置更新公钥时禁用检查。只读 HWND 采集确认 DWM Mica 值为 2，暗色属性由 1 切为明色 0，本机 DPI 为 120（125%）；后续已恢复暗色。已有实例接收内部 PDF 协议与包含中文、空格的绝对 PDF 路径成功，并显示实际注释正文。证据分为 `output/acceptance-native-observations.json` 的交互记录，以及 `acceptance-native-properties*.json` 的只读原生属性采集。

原生最大化子窗口的所属进程、可见性和光标命中已确认，但修复前悬停没有出现 Snap 面板，不能据此将 Snap 记为通过。冷启动中最小化偏好覆盖显式打开请求的问题也已修复并通过回归；两项均需使用最后构建的 GUI 再验。Alt+Space 被本机全局启动器拦截，未记为应用通过。

后续原生 UI 操作遵守用户不占用主桌面的要求，当前保持暂停，尚未获准改用前台测试。官方文档说明 [Windows Computer Use 接管活动桌面前台](https://learn.chatgpt.com/docs/computer-use)，并将[画中画预览列在 macOS 运行方式下](https://learn.chatgpt.com/use-cases/use-your-computer-with-codex)；当前 Windows 插件也无模式切换接口。因此没有可确认的 Windows 画中画启用入口，不能继续要求用户打开一个未经确认的开关。允许前台测试或准备隔离 Windows 环境均需由用户另行决定。

基于最终 debug 和 release 二进制的 NSIS、MSI 均已生成并只读检查，两个配置均包含 Snap、冷启动及标题栏拖动修复。两个 exe 与四个安装包的文件长度、SHA256 和 `NotSigned` 状态已核对；两种 MSI 的版本、整机协议范围、PDF 关联及带引号参数均符合当前配置。证据见 `output/acceptance-bundle-final-debug-artifacts.json`、`acceptance-bundle-final-debug-msi-metadata.json`、`acceptance-bundle-final-release-artifacts.json` 和 `acceptance-bundle-final-release-msi-metadata.json`；独立包副本见 [本次安装包产物入口](../output/final-native-bundles/README.md)。构建和静态检查不证明安装、卸载、系统关联写入、PATH 修改或升级生命周期通过；复现命令见 [Windows 安装与更新](./windows-release.md)。

托盘恢复、任务栏进度、Jump List、通知点击、窗口状态重启恢复、跨屏／跨 DPI、Windows 10 回退，以及实际系统高对比、透明度、节电、滚动条和文字放大仍需补验。浏览器结果不能替代这些系统行为。开发二进制占用已解除；本轮联网依赖审计按用户明确要求跳过，不列为本地验收阻塞项。当前未将 Goal 标为全部验收完成。

更新公钥、更新签名私钥和 Windows 签名证书由正式发布环境提供；普通开发构建的公钥为空，显示发布页更新入口。尚未签名、发布或安装更新，未改动当前系统的文件关联。通知冷启动只定位相应工具，不承诺恢复未持久化的任务结果。

## 平台依据

- [Microsoft Snap Layout 指南](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-snap-layout-menu)：自定义最大化命中区与可贴靠窗口尺寸。
- [Microsoft Acrylic 指南](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)：材质分工及系统偏好回退。
- [Microsoft 高对比主题](https://learn.microsoft.com/en-us/windows/apps/design/accessibility/high-contrast-themes)：尊重用户系统调色板。
- [Microsoft Jump List 任务接口](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-icustomdestinationlist-addusertasks)：任务链接需要参数、图标和 System.Title。
- [Tauri Window API](https://tauri.app/reference/javascript/api/namespacewindow/)：任务栏进度及 FluentOverlay（WebView2 125.0.2535.41+；旧版本不生效）。
- [Tauri updater](https://v2.tauri.app/plugin/updater/)：签名、更新清单和 Windows 安装流程。

现有架构继续复用 React 页面及 Radix 控件。如果未来要求每个控件都使用真正的 WinUI 控件与其 UI Automation 行为，需要另行评估 Windows App SDK 宿主或页面迁移。
