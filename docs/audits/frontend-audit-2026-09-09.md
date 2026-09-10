# 前端一致性审计与修复报告

日期：2026-09-09。仓库：lml-tool。依据：AGENTS.md、oil-frontend、仓库设计规范。范围：前端路由、页面、共享组件、样式、状态与相关测试；未修改 Rust 后端。

## 结论

本轮已完成全量前端入口和共享实现的静态排查、主要页面及嵌套路由的浏览器检查，并修复有证据的一致性、布局和交互问题。修改集中在统一图标来源、Tabs、Toast 主题、弹窗滚动和浮层、文件导入、信息密度、保存期间的关闭边界及旧代码清理。

自动化回归：177 个测试文件全部通过，1016 项测试通过、3 项跳过；typecheck、lint:ci、format:check、生产 build 和 git diff --check 通过。浏览器检查不能替代 Windows 原生集成测试，下文明确记录边界。这里的“完成”表示本次审计范围内已发现的问题已处理，不表示所有设备、数据规模和原生状态都已穷举验证。

## 1. 问题、修改与影响

| 分类 | 问题与依据 | 修改位置 | 最终行为 |
| --- | --- | --- | --- |
| 图标归属 | 侧栏和工具可见性设置维护各自的图标映射，旧字符串 SVG 与组件图标重复 | src/lib/tool-icons.ts、src/components/layout/AppSidebar.tsx、src/pages/settings/FeatureToggle.tsx、src/lib/icons.ts、src/app/tray.ts | 工具图标使用同一 Lucide 映射；原生托盘栅格化需要的 SVG 单独保留 |
| Tabs | 实验室、配置、视觉分组与设置 Tab 使用不同局部表现 | src/components/ui/tabs.tsx、src/components/layout/LabModeTabs.tsx、src/components/layout/ToolConfigLayout.tsx、src/components/visual/VisualHubLayout.tsx、src/components/settings/SectionTabs.tsx 及页面调用点 | 页面状态切换复用 Shadcn Tabs；路由 Tab 保留 NavLink 语义并共享样式；不同语义不强行替换 |
| Toast | Sonner 未显式跟随应用解析后的深浅主题，浏览器顶端无留白 | src/AppLayout.tsx | Toast 跟随 resolvedTheme；保留统一反馈 API 和 Windows 标题栏避让 |
| 页面标题 | 页面头存在大量复述类别的英文 kicker 和纯装饰层级 | src/components/layout/ToolPageHead.tsx、src/index.css、各页面头 | 删除 kicker API 与调用及无用样式，保留标题、必要帮助和操作 |
| 文案 | 上传格式与空状态在同一区域重复；部分说明只复述功能 | FontCard、HsvThresholdPage、ImageDiffPage、TemplateMatchPage、WebcamCapturePage 及设置页 | 保留输入约束、适用条件、操作后果和陌生概念；错误、覆盖、外传等关键后果继续直显 |
| 弹窗结构 | 大量弹窗把标题、长正文和底部按钮放入同一滚动区，尺寸由页面逐个覆盖 | src/components/ui/dialog.tsx、alert-dialog.tsx；环境场景、资源共享、任务中心、源管理、端口、存储、生图、网络、正则等调用点 | 共享按用途的尺寸变体；Header/Footer 固定，DialogBody 独立滚动；关闭标签中文化 |
| 通用长消息 | 独立复查发现 confirm/alert/prompt 的长消息仍在不收缩 Header 中 | src/components/layout/ConfirmProvider.tsx | 长消息移入滚动 Body，避免较矮窗口裁掉底部按钮 |
| 浮层层级 | 对话框内 Select/Popover 等与遮罩使用相同层级，存在遮挡风险 | src/components/ui/select.tsx、popover.tsx、dropdown-menu.tsx、tooltip.tsx | 附属浮层高于对话框；保留各组件的焦点管理 |
| JSON 导入 | 13 个视觉页面重复原生选择、授权和读取代码，未统一浏览器拖拽入口 | src/components/visual/VisualJsonImport.tsx、src/components/ui/file-dropzone.tsx；AffineWarp、BlobLab、ColorLab、CvBench、EdgeCanny、FilterLab、HoughDetect、HsvThreshold、ImageReshape、ImageResize、Morphology、PerspectiveWarp、ThresholdContour | 共享 FileDropzone 的按钮变体；点击和拖拽复用校验与导入回调；原生路径授权保留；参数导入不抢占主图 Ctrl+O |
| Unicode 布局 | 输入、字符明细、规范化纵向堆叠，桌面首屏操作分散 | src/pages/nlp/UnicodePage.tsx | 桌面并排组织输入/明细与规范化工具；保留共享文本、范围限制和当前结果语义 |
| 字体实验室 | 1366×768 初始页内容高约 2003px，字体信息、文本、排版参数全量堆叠 | src/pages/FontLabPage.tsx、src/components/font-lab/FontCard.tsx | 拆成“字体与文本”“排版与导出”；移除未加载字体的重复空信息；保留输入和计算状态 |
| 字体错误反馈 | 独立复查发现全局引擎错误被放进输入 Tab，排版期间看不到错误原因 | src/pages/FontLabPage.tsx | 全局错误放在两个 Tab 上方；系统字体列表错误仍随输入区域显示 |
| 保存边界 | 首页模式配置异步保存时可关闭编辑框，旧回调可能影响后续编辑 | src/pages/HomePage.tsx、src/components/env/EnvironmentScenesPanel.tsx | 编辑器上报忙碌状态并锁定关闭；保存回调按模式身份关闭；新增 pending save + Escape 回归测试 |
| 组件归属 | 通用设置标题组件位于 pages 下，被共享组件反向引用 | src/components/settings/TitleWithHint.tsx 及引用点 | 移到 settings 组件目录，统一引用 |
| 历史代码 | 无生产调用的旧轮播、单任务生图、标题 Hook、导航菜单，以及旧路由重定向 | 见 frontend-cleanup-dry-run-2026-09-09.md | 经用户确认清理 8 个源码/测试文件、21 个旧路由；同步更新真实内部入口与路由映射 |
| 无用依赖 | 删除组件后 embla-carousel-react、@radix-ui/react-navigation-menu 不再使用 | package.json、package-lock.json | 移除两项直接依赖与仅属于它们的 Embla 锁记录；已检查保留包不存在这些依赖的普通依赖引用 |

## 2. 覆盖范围

静态检查入口为 src/main.tsx，结合路由注册、导入关系、字符串引用与最终源码核对。动态调用、Tauri IPC 和 Worker 不能仅凭“搜索无结果”判定无依赖。删除清单先核对生产可达性及专用测试，再经用户确认执行。

| 区域 | 检查对象 |
| --- | --- |
| 应用壳 | AppLayout、TitleBar、AppSidebar、快捷键、RouteAccessibility、CommandPalette、TaskCenter、Toast、ConfirmProvider |
| 首页与机器配置 | /home、/ec2、/ec2/manage、/net/proxy、/net/proxy/manage、/net/interface、/net/interface/manage、/env、/env/projects、/env/profiles、/ports |
| 开发 | /toolchains/dev、/toolchains/install、/mirrors；诊断、安装证据、源预览、源库、备份恢复弹窗 |
| 通用工具 | /nav、/nav/manage、/nav/sync、/pdf-viewer、/file-base64、/code-stats、/font-lab、/image-gen、/look-scanned |
| NLP | /nlp 及分词管理/可视化/对比、/nlp/datasets、/nlp/unicode、/nlp/diff、/nlp/embedding、/nlp/regex |
| 视觉分组 | /color-lab/hsv、/color-lab/adjust；/segment/threshold、/segment/canny、/segment/hough；/geom/resize、/geom/reshape、/geom/affine、/geom/perspective；/detect/blob、/detect/measure |
| 视觉独立页 | /analytics、/template-match、/image-diff、/morphology、/filter-lab、/webcam-capture、/cv-bench |
| 设置 | /settings/general、/settings/ai、/settings/data、/settings/backup、/settings/diagnostics、/settings/about；各分区共享标题、表单、导入和提示组件 |
| 共享层 | UI 基础组件、PageShell/ToolPageHead、Tabs/路由 Tabs、FileDropzone、视觉导入/共享、字体卡片、设置标题、图标映射、路由与反馈 |

浏览器证据位于 [frontend-browser-evidence-2026-09-09.json](frontend-browser-evidence-2026-09-09.json)。其中保留分阶段记录：没有 stage 的记录是审查过程快照；final 是修改后记录；settled 是等待主标题加载后的复核。部分 early/final 记录只捕获到异步加载状态，不能单独作为页面完整验证依据，同一路由以后续 settled 记录为准。数据包含可见文本、视口和主内容区宽高，不包含用户配置文件内容。

主要视口为 1366×768。字体页修改后首个 Tab 的主区 scrollHeight 为 768px（修改前约 2003px），主区 clientWidth 与 scrollWidth 均为 1290px，未出现横向溢出。页面允许符合任务需求的纵向滚动；不以“没有任何滚动”作为通过条件。源码迁移保留图像预览画布等确有用途的几何限制，没有为了消除固定尺寸而破坏图像工作区。

## 3. 验证结果

| 验证 | 结果 | 说明 |
| --- | --- | --- |
| npm run typecheck | 通过 | 包含测试 TypeScript 检查 |
| npm run lint:ci | 通过 | 零 warning 门槛 |
| npm run format:check | 通过 | 前端和测试格式 |
| npm test | 通过 | 177 文件；1016 passed、3 skipped，共 1019 项 |
| npm run build | 通过 | Vite 生产构建 |
| git diff --check | 通过 | 无补丁空白错误 |
| 独立自检 | 完成并修复发现项 | 无历史上下文的独立初审，及最终源码复查；最终两项为通用长消息滚动、字体错误跨 Tab 可见性 |
| 浏览器检查 | 完成前端页面结构及代表性操作检查 | 原生桥接缺失导致的加载错误仅作为错误状态检查，不当作真实机器运行成功 |

测试调整包括：字体加载后显式进入排版 Tab；关闭按钮的可访问名称改为中文后同步更新生图、端口和 Dialog 测试；首页新增保存未结束时 Escape/关闭不可用、完成后关闭的测试。保留真实交互断言，不仅检查 CSS 类名。首轮失败定位为旧关闭标签、Tab 操作未激活，随后全部回归通过。

## 4. 清理影响与保留项

- 用户已明确确认 Dry run 清单。21 个旧 hash 地址不再重定向到原工具，而按未知路由回首页；旧收藏受影响。没有删除用户配置、缓存或 Git 历史。
- TitleWithHint 是迁移而非功能删除；生图当前队列、资源共享、回放/传递操作及路由可访问性机制保留。
- CV 参数文件中的历史操作格式具有真实导入兼容用途，不能因含“兼容”字样就当死代码删除；本次保留。
- npm 离线卸载遇到环境缓存权限与缺失的无关 Tailwind 包缓存，未通过网络更新依赖树；最后只精确调整已核对的 package/lock 条目，没有重新解析或升级其他依赖。

## 5. 验证边界与剩余风险

本轮未执行真实 EC2 操作、网卡/IP/DNS 切换、系统代理写入、进程终止、安装/卸载工具、密钥保存、真实模型下载或外部生图请求。相关前端交互依赖现有 mock 回归及源码核对，不能据此宣称 Windows 原生端到端通过。

浏览器没有 Tauri 桥接，部分页面显示原生能力不可用、配置加载失败或等待本机状态。这些状态与生产桌面正常数据状态不同。系统高对比度、真实 Mica 合成、不同 DPI、多显示器、长时间运行以及所有大数据量结果状态尚未逐一实机验证。保留现有平台语义和主题 token，但不将其描述为已实测。

本次新增共享 JSON 入口已通过类型检查、构建和现有视觉参数交互测试；未在真实 Windows 文件选择器中逐个重复 13 页的路径授权流程。源码仍执行 syncFileReadAllowlist 后读取原生路径，浏览器 File 对象不冒充磁盘路径。

## 6. 变更文件索引

下列列表由最终工作区差异生成，用于逐文件复核；M 为修改，D 为清理，?? 为新增。详细行为归类见第 1 节。

```text
 M package-lock.json
 M package.json
 M src/AppLayout.tsx
 M src/app/tray.ts
 M src/components/development/CustomSourceLibrary.tsx
 M src/components/development/RawOutputDialog.tsx
 M src/components/env/EnvironmentScenesPanel.tsx
 M src/components/font-lab/FontCard.tsx
 D src/components/home/ToolCarousel.tsx
 M src/components/image-gen/ImageGenDeleteDialog.tsx
 M src/components/image-gen/ImageGenPromptBar.tsx
 M src/components/image-gen/ImageGenPromptDialog.tsx
 D src/components/image-gen/ImageGenTaskStatus.tsx
 M src/components/layout/AppSidebar.tsx
 M src/components/layout/ConfirmProvider.tsx
 M src/components/layout/LabModeTabs.tsx
 M src/components/layout/TaskCenter.tsx
 M src/components/layout/ToolConfigLayout.tsx
 M src/components/layout/ToolPageHead.tsx
 M src/components/proxy/BypassRulesDialog.tsx
 M src/components/settings/SectionTabs.tsx
 M src/components/settings/SettingsSection.tsx
 M src/components/ui/alert-dialog.tsx
 M src/components/ui/command.tsx
 M src/components/ui/dialog.tsx
 M src/components/ui/dropdown-menu.tsx
 M src/components/ui/file-dropzone.tsx
 D src/components/ui/navigation-menu.tsx
 M src/components/ui/popover.tsx
 M src/components/ui/select.tsx
 M src/components/ui/tabs.tsx
 M src/components/ui/tooltip.tsx
 M src/components/visual/VisualHubLayout.tsx
 M src/components/visual/VisualResourceDialog.tsx
 D src/hooks/useDocumentTitle.ts
 D src/hooks/useImageGenTask.ts
 M src/hooks/useKeyboardShortcuts.tsx
 M src/index.css
 M src/lib/icons.ts
 D src/lib/image-gen-task.ts
 M src/lib/lab-navigation.ts
 M src/lib/routes.ts
 M src/main.tsx
 M src/pages/AffineWarpPage.tsx
 M src/pages/AnalyticsLabPage.tsx
 M src/pages/BlobLabPage.tsx
 M src/pages/CodeStatsPage.tsx
 M src/pages/ColorLabPage.tsx
 M src/pages/CvBenchPage.tsx
 M src/pages/Ec2Page.tsx
 M src/pages/EdgeCannyPage.tsx
 M src/pages/EnvPage.tsx
 M src/pages/FileBase64Page.tsx
 M src/pages/FilterLabPage.tsx
 M src/pages/FontLabPage.tsx
 M src/pages/HomePage.tsx
 M src/pages/HoughDetectPage.tsx
 M src/pages/HsvThresholdPage.tsx
 M src/pages/ImageDiffPage.tsx
 M src/pages/ImageGenPage.tsx
 M src/pages/ImageReshapePage.tsx
 M src/pages/ImageResizePage.tsx
 M src/pages/LookScannedPage.tsx
 M src/pages/MeasureAnnotatePage.tsx
 M src/pages/MorphologyPage.tsx
 M src/pages/NavPage.tsx
 M src/pages/NlpPage.tsx
 M src/pages/PdfViewerPage.tsx
 M src/pages/PerspectiveWarpPage.tsx
 M src/pages/PortsPage.tsx
 M src/pages/TemplateMatchPage.tsx
 M src/pages/ThresholdContourPage.tsx
 M src/pages/WebcamCapturePage.tsx
 M src/pages/net/NetworkPage.tsx
 M src/pages/net/ProxyPage.tsx
 M src/pages/nlp/DatasetLabPage.tsx
 M src/pages/nlp/EmbeddingLabPage.tsx
 M src/pages/nlp/RegexPage.tsx
 M src/pages/nlp/TextDiffPage.tsx
 M src/pages/nlp/UnicodePage.tsx
 M src/pages/settings/ActivityLogSettings.tsx
 M src/pages/settings/AgentIntegrationSettings.tsx
 M src/pages/settings/CliParitySettings.tsx
 M src/pages/settings/FeatureToggle.tsx
 M src/pages/settings/HealthCheckSettings.tsx
 M src/pages/settings/McpSettings.tsx
 M src/pages/settings/SettingsPage.tsx
 M src/pages/settings/StorageSettings.tsx
 D src/pages/settings/TitleWithHint.tsx
 M src/pages/settings/config-forms/ProxyConfigForm.tsx
 M src/pages/toolchains/SourceDownloadsPage.tsx
 M src/pages/toolchains/ToolManagementPage.tsx
 M tests/dialog.busy.test.tsx
 M tests/font-lab-page.test.tsx
 M tests/home-workbench.test.tsx
 D tests/image-gen-task.test.ts
 M tests/image-gen.draft.test.tsx
 M tests/ports-page.interaction.test.tsx
 D tests/useDocumentTitle.test.tsx
?? docs/audits/
?? src/components/settings/TitleWithHint.tsx
?? src/components/visual/VisualJsonImport.tsx
?? src/lib/tool-icons.ts
```
