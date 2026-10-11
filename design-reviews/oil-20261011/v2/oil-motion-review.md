# oil-motion：逐页状态与动作优化稿

本产品的优化重点是状态反馈、定位、取消和上下文保持。oil-motion 对视频或序列帧的适用范围已核对，本稿没有引入无业务需要的视频、图集或滚动长动画。下表是逐页动作设计；Mock 仅演示代表性交互，不代表生产执行链已实现。

| 页面 | 当前功能 | 优化设计 | 源码入口 |
|---|---|---|---|
| home | HomePage.tsx、workbench-home.ts：工作/居家两模式、四类配置摘要、环境检测、最近操作、预览确认及步骤结果 | 模式卡不移动；状态固定区更新；切换中锁住重复请求；失败显示对应步骤和恢复结果 | src/pages/HomePage.tsx |
| agent-trace | AgentTracePage.tsx：来源扫描、文件/目录导入、搜索、会话范围、六分析 Tab、证据定位、报告及手动 LLM 复盘 | 定位操作将焦点送至目标事件并短暂强调；保留返回来源上下文；不因每次分析刷新重播整库入场 | src/pages/agent-trace/AgentTracePage.tsx |
| ec2 | Ec2Page.tsx、Ec2InstanceTable.tsx：租户、区域、搜索、运行状态、详情、开关机/重启/强关及追踪 | 请求受理和实际状态确认分别显示；同一实例位置稳定；超时停止自动追踪；重启不显示虚假完成 | src/pages/Ec2Page.tsx |
| net-proxy | ProxyPage.tsx：实际状态、开启关闭、代理 Profile、多选排除 Profile、规则查看、Intranet、当前与待应用值 | 修改选择只更新待应用值；应用反馈原位出现；保留当前实际值直到重新读取完成 | src/pages/net/ProxyPage.tsx |
| net-interface | NetworkPage.tsx、NetworkDiagnosticsPanel.tsx、NetworkConfigForm.tsx：网卡状态、DHCP/静态 Profile、变更预览、诊断、DNS/TCP探测、方案编辑 | 网络状态与操作状态不混淆；变更确认展现前后差异；DNS/TCP探测由用户发起，保留上次结果 | src/pages/net/NetworkPage.tsx |
| env | EnvPage.tsx、ProjectSessionPanel.tsx、EnvironmentScenesPanel.tsx、EnvProjectsConfigForm.tsx、EnvConfigForm.tsx：用户变量、五个 Tab、密钥、会话参数、四类场景及项目定义 | 项目/Profile身份稳定；隐藏密钥不随过渡闪现；会话预览后启动；用户变量生效条件直接保留 | src/pages/EnvPage.tsx |
| ports | PortsPage.tsx、PortMonitorPanel.tsx：查询、筛选、协议、刷新、风险、分页、进程身份预览、强制选项、采样与历史 | 刷新保持监听身份和滚动位置；变化记录只对新增条目轻淡入；失败不生成“消失”事件；暂停/离开停止采样 | src/pages/PortsPage.tsx |
| assets-models | ModelResourcesPage.tsx；TokenizerManagerPage；EmbeddingAssets/EmbeddingModelsPanel；model-inventory | 文件下载仅更新对应行；切换来源清空过期清单；缓存删除先影响预览 | src/pages/ModelResourcesPage.tsx |
| assets-images | PodmanImagesPage.tsx | 行内阶段和校验更新；取消保留结果说明；不弹跳，不模拟容器启动 | src/pages/toolchains/PodmanImagesPage.tsx |
| assets-store | StoreAppsPage.tsx | 查询替换结果；收藏检查逐项状态，无列表重排 | src/pages/StoreAppsPage.tsx |
| assets-materials | MaterialsPage；ImageMaterialsPanel；LogoMaterialsPanel | 预览淡入、选择边界稳定；批量导出逐项进度；不做卡片上浮 | src/pages/MaterialsPage.tsx |
| toolchains-dev | DiagnosticsPage.tsx | 重新检测仅更新检测区域；未知/可选未安装不显示成功动画 | src/pages/toolchains/DiagnosticsPage.tsx |
| toolchains-install | ToolManagementPage.tsx | 操作计划前置；执行状态固定位置；管理器切换重置失效目标 | src/pages/toolchains/ToolManagementPage.tsx |
| dll-dependencies | DllDependenciesPage.tsx；DllDependencyGraph.tsx | 展开树只影响分支；选择模块保留表格位置；图与列表切换不用镜头动画 | src/pages/toolchains/DllDependenciesPage.tsx |
| llm-benchmark | LlmBenchmarkPage.tsx | 正式请求进度独立于预热；流式结果原位更新；停止后结果保留 | src/pages/LlmBenchmarkPage.tsx |
| decision-lab | DecisionLabPage；DecisionStateEditor；DecisionQuestionEditor | 等待状态固定；取消阻断旧响应；输入编辑不改变结果快照 | src/pages/DecisionLabPage.tsx |
| mirrors | SourceDownloadsPage.tsx；SourcePresetPicker；CustomSourceLibrary | 先预览配置变化；测试状态仅在网络测试区；配置来源保持可追溯 | src/pages/toolchains/SourceDownloadsPage.tsx |
| smart-input | VoiceInputPage.tsx；输入状态、恢复结果、输入/词典/应用规则/高级四个 Tab | 按住、松开、转写、回填分阶段；恢复正文独立保留，取消不覆盖已完成结果。 | src/pages/VoiceInputPage.tsx |
| minimax-transcribe | MiniMaxPages.tsx MiniMaxTranscribePage | 提交后固定上传与转录状态；字幕格式切换保留来源和当前编辑，不虚构取消 API。 | src/pages/minimax/MiniMaxPages.tsx |
| minimax-synthesize | MiniMaxPages.tsx；VoicePicker.tsx；SpeechPlayer.tsx | 生成状态在播放器原位替换；播放进度与定位同步；历史原文不随草稿改变。 | src/pages/minimax/MiniMaxPages.tsx |
| minimax-subscription | MiniMaxSubscriptionPage；QuotaChart.tsx 的使用合同 | 刷新保留上次更新时间和用量；未知数据不画成零；不播放额度庆祝动画。 | src/pages/minimax/MiniMaxPages.tsx |
| nav | NavPage.tsx；NavConfigForm.tsx；NavSyncSettings.tsx | 搜索和分组只过滤资源墙；编辑和同步状态留在对应工作区。 | src/pages/NavPage.tsx |
| pdf-viewer | PdfViewerPage.tsx；PdfAnnotationList.tsx | 选择注释同步页码和高亮；缩放以纸张为中心，保持选中批注可见。 | src/pages/PdfViewerPage.tsx |
| parquet-viewer | ParquetViewerPage.tsx | 分页、排序和 SQL 状态只更新数据网格；结构与 Row group 选择身份稳定。 | src/pages/ParquetViewerPage.tsx |
| file-base64 | FileBase64Page.tsx；Base64TextPanel.tsx | 方向切换显示对应输入类型；转换后原位替换输出，预览截断边界直接显示。 | src/pages/FileBase64Page.tsx |
| code-stats | CodeStatsPage.tsx；CodeStatsCharts.tsx 使用合同；CodeStatsTable.tsx | 扫描进度固定；语言和文件明细共享结果身份；取消保留上次完整报告。 | src/pages/CodeStatsPage.tsx |
| image-gen | ImageGenPage.tsx；ImageGenSidebar、History、Preview、MaskEditor | 草稿画布、蒙版编辑和队列状态互不覆盖；取消只影响对应任务；结果原位替换。 | src/pages/ImageGenPage.tsx |
| settings-general | 外观主题预览与即时选项；启动关闭独立表单；工具可见性独立开关目录 | 主题直接替换；自启动联动最小化可用状态；保存反馈留在当前子页 | src/pages/settings/SettingsSectionContent.tsx |
| settings-ai | LLM连接表单与连接状态；图像服务表单/TOML；MCP监听与鉴权、工具授权；Skill/MCP客户端接入列表 | 测试与保存状态分开；每客户端保留行位置；更换Token直接显示重集成后果 | src/pages/settings/SettingsSectionContent.tsx |
| settings-data | 容量分布、实际/兼容路径、存储迁移、缓存优化；NLP缓存迁移；下载代理；草稿恢复 | 影响预览不移动路径；迁移阶段固定位置；下载代理只影响新下载；关闭草稿先确认 | src/pages/settings/SettingsSectionContent.tsx |
| settings-backup | 导出配置段与双口令；导入文件/口令/方式；预览后显示恢复对照 | 两任务独立反馈；先预览后恢复；凭据和覆盖后果直接可见 | src/pages/settings/ConfigBackupSettings.tsx |
| settings-diagnostics | 检查项、环境概览、凭据存储状态；日志列表；折叠完整配置 | 刷新保持检查项位置；错误在项目旁；日志历史和本次任务分开 | src/pages/settings/SettingsSectionContent.tsx |
| settings-about | 版本与检查状态；更新说明；CLI/GUI对照表 | 检查、下载、安装分阶段；无更新前不显示成功或安装按钮 | src/pages/settings/SettingsSectionContent.tsx |
