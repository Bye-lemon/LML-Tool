# 全页面依赖迁移与工程优化

日期：2026-09-29。范围来自 `src/main.tsx`、六个设置分区、嵌入式配置管理和资产中心子页面。本次覆盖工程迁移、状态一致性、交互响应与资源管理，逐项记录改动和验证证据。

2026-09-30 更新：项目依赖及后续的 uv 项目启动检查已移除。下文相关条目与验证数量保留为当时的审查记录，不代表当前功能范围。

## 范围与结论

源码清单覆盖 `src/pages` 下全部 83 个 TSX 文件，其中 45 个包含 Effect，52 个包含异步操作。布局和配置表单是间接页面入口，并非 83 条独立路由。生产路由回归另外按 58 个入口执行。

前序迁移已把全部前端纳入 React Compiler 1.0、React Hooks 推荐规则与 TypeScript 6 检查；已修复列表虚拟化、配置草稿、图表事件类型、预览取消和 PDF Viewer 生命周期。本轮继续落实页面行为优化，并保留已符合要求的实现。

## 本轮实施

| 改进               | 涉及页面                                                                                                      | 行为与收益                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 最新导入意图与取消 | 颜色调整、HSV、阈值、Canny、形态学、滤镜、Hough、Blob、缩放、画布、仿射、透视、测量、分析、图像对比、模板匹配 | 新文件、清空、共享资源接收或卸载使旧读取及解码失效；双输入页面按槽独立管理。原生文件仍经路径授权读取。读取和 ImageBitmap 本身不能强制中断，过期结果不提交，Bitmap 仍释放。 |
| 图像状态按字段订阅 | 所有视觉工作区（含图像生成、扫描件、摄像头、CV 管线）                                                         | 参数变更只通知该字段的状态订阅者；共享资源的全局修订仍通知资源面板。关闭的分享面板不订阅和遍历图像资源，打开时读取最新状态。                                               |
| 重计算移出渲染     | 仿射、模板匹配，以及共用延迟预览消费者                                                                        | 参数变更先呈现，防抖后计算；失效帧实际取消；旧结果立即失效，导出和分享不能使用失效结果。这两个算法仍在主线程执行，不能据此声称已经使用 Worker。                            |
| PDF 扫描资源管理   | 扫描件页面                                                                                                    | 每次栅格化保留 LoadingTask，成功、加载失败、渲染失败和取消均销毁；DPI 变更和卸载取消 RenderTask，并释放页面 Canvas。                                                       |
| 图像 DPI 内存      | 扫描件页面                                                                                                    | DPI 只改变点尺寸，复用文档拥有的像素；PDF 原始字节与 seed 共用一份已复制的数据。效果函数不修改输入。                                                                       |
| 扫描导入与进度     | 扫描件页面                                                                                                    | 原生与浏览器导入都保护晚返回；预览帧在输入变化时取消；多页导出在页间让出执行权，使状态更新能呈现。                                                                         |
| 摄像头请求所有权   | 摄像头页面                                                                                                    | 离开页面后返回的授权流立即停止，已绑定流在停止及卸载时释放。                                                                                                               |
| 原生订阅回调       | 环境、网络、工具链、Trace、图像历史及配置刷新                                                                 | 使用 React Effect Event 读取最新已提交回调，保留订阅依赖；回调变化不重建原生订阅。                                                                                         |
| 任务进度生命周期   | Embedding、扫描件、应用更新、诊断导出                                                                         | 进度更新直接替换任务，不在每次更新前删除任务；完成或卸载才清理。                                                                                                           |
| 资产中心首次加载   | 模型仓库、容器镜像                                                                                            | 首次仅加载当前 Tab；访问后保留挂载和草稿，切 Tab 不触发取消下载；切换时保留其他 URL 参数。                                                                                 |
| 查询管理轮询       | 项目依赖                                                                                                      | 使用 TanStack Query 去重请求、共享相同数据引用和缓存；窗口隐藏时暂停界面轮询，回到窗口后刷新。任务仍由后端执行；读状态失败不自动重试。                                     |
| Unicode 搜索       | Unicode 检查                                                                                                  | 每次文本分析只建一次搜索索引，查询复用预处理字符串；复用 TextEncoder，保留编码、偏移、大小写和特征筛选语义。                                                               |
| 设置异步入口       | 健康检查、启动与关闭                                                                                          | 导出锁覆盖保存对话框阶段；捕获对话框错误，离页后的选择不发起导出；使用无百分比的忙碌状态。自启动读取的过期返回不更新当前状态。                                             |

## 采用的官方实践

- React：Effect Event 仅用于 Effect 安装的事件回调，读取最新提交值；保留真实订阅依赖。[useEffectEvent](https://react.dev/reference/react/useEffectEvent)
- React：lazy 声明在组件外；用 Suspense 管理首次模块加载。资产 Tab 曾启动的任务依赖挂载保留，因此不采用会运行 Effect 清理的隐藏方式。[lazy](https://react.dev/reference/react/lazy)
- TanStack Query：使用查询键、缓存、结构共享和明确的轮询/重试选项。[Important Defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults)
- PDF.js：LoadingTask 拥有加载、传输和 Worker 的清理。[PDFDocumentLoadingTask](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFDocumentLoadingTask.html)

## 验证

专项测试覆盖导入乱序、清空、卸载、跨页资源接收、原生路径读取、PDF 成功与失败清理、加载/渲染取消、DPI 像素复用、晚返回摄像头流、任务连续进度、订阅最新回调、资产首次加载和草稿保留、Unicode 搜索以及诊断保存对话框。

| 检查层级                 | 结果                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 全量前端测试             | 229 个文件通过；1295 项通过、3 项可选 Python 检查跳过。439.31 秒。                                                                                |
| 第一批专项回归           | 9 个文件、30 项通过：导入、原生入口、工作区、资源释放、Tab 和项目依赖。                                                                           |
| 第二批专项回归           | 7 个文件、31 项通过：诊断导出、几何掩码、Unicode、共享面板和预览。                                                                                |
| 最后资源归属修补回归     | 4 个文件、20 项通过，含新增扫描页面的文档/DPI 归属及旧请求晚返回检查。                                                                            |
| 可选 Python 补跑         | 指定现成 Python 后 27 项全部通过，覆盖全量中跳过的 3 项；AST 与 NumPy 实际运行，cv2 边界仍使用 stub。                                             |
| 全前端静态检查           | TypeScript 6、普通 ESLint、Compiler ESLint 均通过，零 warning；全项目格式检查通过。                                                               |
| 最终生产构建             | 通过；3769 个模块，47.89 秒。保留两条原有 OpenCV 动态导入无效提示。                                                                               |
| 最终生产路由             | 58 个入口均未出现路由错误边界或持续加载；另切换检查 16 个设置 Tab。                                                                               |
| 浏览器实际交互           | 资产 Tab 往返保留输入和 URL 参数；Unicode 零宽搜索显示 1/5，U+200B 的 UTF-16 偏移保持为 5。                                                       |
| PDF 真正 Worker / Canvas | 两轮文本、注释、scale 1.2 / rotation 90 渲染通过；扫描栅格化 72 DPI 得到 240×320、144 DPI 得到 480×640，两页非空像素均通过；控制台无 error/warn。 |

扫描结果使用文档引用和 DPI 作为归属；文档替换或 DPI 改变后，旧页面立即从预览、导出和共享资源中失效。过期请求即使晚返回也不能恢复旧资源。

日志保存在本地忽略目录 `output/page-optimization/`；源码机制清单为该目录的 `source-inventory.json`。专项和补跑包含与全量重叠的用例，不相加统计。最后的资源归属修补另行回归，新增页面测试文件没有计入先前启动的 229 文件全量运行。

路由加载检查不等于所有原生功能验收：浏览器中的 Windows IPC 读取可能显示宿主不可用或读取失败；本次没有进行真实 Registry 下载、模型推理和 Windows 权限交互。真实 PDF 回归通过独立测试入口执行，不代替主窗口的原生文件选择验收。jsdom 的 `Window.scrollTo` 提示不构成测试失败。

## 全部源码入口清单

下表区分本轮直接优化、共用机制优化和保留已有迁移实现；没有新的收益点的页面保留行为，并纳入全量编译、规则和回归检查。

| 源码入口                                                                                                           | 本轮状态         | 检查或优化内容                                             |
| ------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------------------------------------------------- |
| [AffineWarpPage.tsx](../../src/pages/AffineWarpPage.tsx)                                                           | 本轮直接优化     | 导入取消、延迟重计算                                       |
| [AnalyticsLabPage.tsx](../../src/pages/AnalyticsLabPage.tsx)                                                       | 本轮直接优化     | 导入与 EXIF 过期保护                                       |
| [AssetCenterPage.tsx](../../src/pages/AssetCenterPage.tsx)                                                         | 本轮直接优化     | 首次加载、保留已访问 Tab                                   |
| [BlobLabPage.tsx](../../src/pages/BlobLabPage.tsx)                                                                 | 共用机制优化     | 导入取消、按字段订阅、资源面板按需更新                     |
| [CodeStatsPage.tsx](../../src/pages/CodeStatsPage.tsx)                                                             | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [ColorLabPage.tsx](../../src/pages/ColorLabPage.tsx)                                                               | 共用机制优化     | 导入取消、按字段订阅、资源面板按需更新                     |
| [CvBenchPage.tsx](../../src/pages/CvBenchPage.tsx)                                                                 | 共用机制优化     | 按字段订阅、资源面板按需更新；保留原有处理链路             |
| [DecisionLabPage.tsx](../../src/pages/DecisionLabPage.tsx)                                                         | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [Ec2Page.tsx](../../src/pages/Ec2Page.tsx)                                                                         | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [EdgeCannyPage.tsx](../../src/pages/EdgeCannyPage.tsx)                                                             | 共用机制优化     | 导入取消、按字段订阅、资源面板按需更新                     |
| [EnvPage.tsx](../../src/pages/EnvPage.tsx)                                                                         | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [FileBase64Page.tsx](../../src/pages/FileBase64Page.tsx)                                                           | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [FilterLabPage.tsx](../../src/pages/FilterLabPage.tsx)                                                             | 共用机制优化     | 导入取消、按字段订阅、资源面板按需更新                     |
| [FontLabPage.tsx](../../src/pages/FontLabPage.tsx)                                                                 | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [HomePage.tsx](../../src/pages/HomePage.tsx)                                                                       | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [HoughDetectPage.tsx](../../src/pages/HoughDetectPage.tsx)                                                         | 共用机制优化     | 导入取消、按字段订阅、资源面板按需更新                     |
| [HsvThresholdPage.tsx](../../src/pages/HsvThresholdPage.tsx)                                                       | 本轮直接优化     | 导入、清空和共享接收保护                                   |
| [ImageDiffPage.tsx](../../src/pages/ImageDiffPage.tsx)                                                             | 本轮直接优化     | 独立输入槽保护                                             |
| [ImageGenPage.tsx](../../src/pages/ImageGenPage.tsx)                                                               | 共用机制优化     | 按字段订阅、资源面板按需更新；保留原有处理链路             |
| [ImageReshapePage.tsx](../../src/pages/ImageReshapePage.tsx)                                                       | 本轮直接优化     | 导入、清空和共享接收保护                                   |
| [ImageResizePage.tsx](../../src/pages/ImageResizePage.tsx)                                                         | 本轮直接优化     | 导入、清空和共享接收保护                                   |
| [LlmBenchmarkPage.tsx](../../src/pages/LlmBenchmarkPage.tsx)                                                       | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [LookScannedPage.tsx](../../src/pages/LookScannedPage.tsx)                                                         | 本轮直接优化     | PDF 生命周期、导入与 DPI 取消                              |
| [MeasureAnnotatePage.tsx](../../src/pages/MeasureAnnotatePage.tsx)                                                 | 本轮直接优化     | 导入与清空保护                                             |
| [ModelResourcesPage.tsx](../../src/pages/ModelResourcesPage.tsx)                                                   | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [MorphologyPage.tsx](../../src/pages/MorphologyPage.tsx)                                                           | 共用机制优化     | 导入取消、按字段订阅、资源面板按需更新                     |
| [NavPage.tsx](../../src/pages/NavPage.tsx)                                                                         | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [NlpPage.tsx](../../src/pages/NlpPage.tsx)                                                                         | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [PdfViewerPage.tsx](../../src/pages/PdfViewerPage.tsx)                                                             | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [PerspectiveWarpPage.tsx](../../src/pages/PerspectiveWarpPage.tsx)                                                 | 本轮直接优化     | 导入与清空保护，保留坐标输入                               |
| [PortsPage.tsx](../../src/pages/PortsPage.tsx)                                                                     | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [TemplateMatchPage.tsx](../../src/pages/TemplateMatchPage.tsx)                                                     | 本轮直接优化     | 独立输入保护、延迟匹配                                     |
| [ThresholdContourPage.tsx](../../src/pages/ThresholdContourPage.tsx)                                               | 共用机制优化     | 导入取消、按字段订阅、资源面板按需更新                     |
| [ToolConfigPage.tsx](../../src/pages/ToolConfigPage.tsx)                                                           | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [WebcamCapturePage.tsx](../../src/pages/WebcamCapturePage.tsx)                                                     | 本轮直接优化     | 晚返回流释放                                               |
| [agent-trace/AgentTracePage.tsx](../../src/pages/agent-trace/AgentTracePage.tsx)                                   | 共用机制优化     | 订阅使用最新已提交回调；保留查询与虚拟列表                 |
| [net/NetLayout.tsx](../../src/pages/net/NetLayout.tsx)                                                             | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [net/NetworkPage.tsx](../../src/pages/net/NetworkPage.tsx)                                                         | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [net/ProxyPage.tsx](../../src/pages/net/ProxyPage.tsx)                                                             | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [net/shared.tsx](../../src/pages/net/shared.tsx)                                                                   | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [nlp/DatasetLabPage.tsx](../../src/pages/nlp/DatasetLabPage.tsx)                                                   | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [nlp/EmbeddingLabPage.tsx](../../src/pages/nlp/EmbeddingLabPage.tsx)                                               | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [nlp/NlpLayout.tsx](../../src/pages/nlp/NlpLayout.tsx)                                                             | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [nlp/RegexPage.tsx](../../src/pages/nlp/RegexPage.tsx)                                                             | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [nlp/TextDiffPage.tsx](../../src/pages/nlp/TextDiffPage.tsx)                                                       | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [nlp/TokenizerManagerPage.tsx](../../src/pages/nlp/TokenizerManagerPage.tsx)                                       | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [nlp/UnicodePage.tsx](../../src/pages/nlp/UnicodePage.tsx)                                                         | 本轮直接优化     | 搜索索引、编码器复用                                       |
| [settings/ActivityLogSettings.tsx](../../src/pages/settings/ActivityLogSettings.tsx)                               | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/AgentIntegrationSettings.tsx](../../src/pages/settings/AgentIntegrationSettings.tsx)                     | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/AppearanceSettings.tsx](../../src/pages/settings/AppearanceSettings.tsx)                                 | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/CliParitySettings.tsx](../../src/pages/settings/CliParitySettings.tsx)                                   | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/ConfigBackupSettings.tsx](../../src/pages/settings/ConfigBackupSettings.tsx)                             | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/ConfigEditorPanel.tsx](../../src/pages/settings/ConfigEditorPanel.tsx)                                   | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/FeatureToggle.tsx](../../src/pages/settings/FeatureToggle.tsx)                                           | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/GeneralSettings.tsx](../../src/pages/settings/GeneralSettings.tsx)                                       | 本轮直接优化     | 自启动读取晚返回保护                                       |
| [settings/HealthCheckSettings.tsx](../../src/pages/settings/HealthCheckSettings.tsx)                               | 本轮直接优化     | 导出锁、对话框错误、真实忙碌状态                           |
| [settings/LlmSettings.tsx](../../src/pages/settings/LlmSettings.tsx)                                               | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/McpSettings.tsx](../../src/pages/settings/McpSettings.tsx)                                               | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/NavSyncSettings.tsx](../../src/pages/settings/NavSyncSettings.tsx)                                       | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/NetworkProxySettings.tsx](../../src/pages/settings/NetworkProxySettings.tsx)                             | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/NlpCacheSettings.tsx](../../src/pages/settings/NlpCacheSettings.tsx)                                     | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/SettingsPage.tsx](../../src/pages/settings/SettingsPage.tsx)                                             | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/SettingsSectionContent.tsx](../../src/pages/settings/SettingsSectionContent.tsx)                         | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/StorageSettings.tsx](../../src/pages/settings/StorageSettings.tsx)                                       | 保留已有迁移实现 | 设置加载边界、类型与 Hook 规则检查；保留现有状态与操作契约 |
| [settings/config-forms/ConfigFormSection.tsx](../../src/pages/settings/config-forms/ConfigFormSection.tsx)         | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/Ec2ConfigForm.tsx](../../src/pages/settings/config-forms/Ec2ConfigForm.tsx)                 | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/EnvConfigForm.tsx](../../src/pages/settings/config-forms/EnvConfigForm.tsx)                 | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/EnvProjectsConfigForm.tsx](../../src/pages/settings/config-forms/EnvProjectsConfigForm.tsx) | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/ImageGenConfigForm.tsx](../../src/pages/settings/config-forms/ImageGenConfigForm.tsx)       | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/NavConfigForm.tsx](../../src/pages/settings/config-forms/NavConfigForm.tsx)                 | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/NetworkConfigForm.tsx](../../src/pages/settings/config-forms/NetworkConfigForm.tsx)         | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/ProxyConfigForm.tsx](../../src/pages/settings/config-forms/ProxyConfigForm.tsx)             | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [settings/config-forms/SecretInput.tsx](../../src/pages/settings/config-forms/SecretInput.tsx)                     | 保留已有迁移实现 | 表单与公开类型检查，保留文件授权和草稿语义                 |
| [toolchains/DiagnosticsPage.tsx](../../src/pages/toolchains/DiagnosticsPage.tsx)                                   | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [toolchains/PodmanImagesPage.tsx](../../src/pages/toolchains/PodmanImagesPage.tsx)                                 | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| `toolchains/ProjectDependenciesPage.tsx`（已移除）                                                                 | 本轮直接优化     | 查询缓存轮询                                               |
| [toolchains/SourceDownloadsPage.tsx](../../src/pages/toolchains/SourceDownloadsPage.tsx)                           | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [toolchains/ToolManagementPage.tsx](../../src/pages/toolchains/ToolManagementPage.tsx)                             | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [toolchains/ToolchainsLayout.tsx](../../src/pages/toolchains/ToolchainsLayout.tsx)                                 | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [visual/ColorLabHubLayout.tsx](../../src/pages/visual/ColorLabHubLayout.tsx)                                       | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [visual/DetectLabLayout.tsx](../../src/pages/visual/DetectLabLayout.tsx)                                           | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [visual/GeomLabLayout.tsx](../../src/pages/visual/GeomLabLayout.tsx)                                               | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
| [visual/SegmentLabLayout.tsx](../../src/pages/visual/SegmentLabLayout.tsx)                                         | 保留已有迁移实现 | 全局 Compiler、Hook 规则、TS6 和现有生命周期/查询/图表交互 |
