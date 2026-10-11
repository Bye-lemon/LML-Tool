# oil-ui：逐页界面优化稿

按当前源码功能逐页设计，保留 Windows Fluent/Mica 方向。共享导航与基础控件，主体围绕各页的输入、操作、结果和风险组织。

| 页面 | 当前功能 | 优化设计 | 源码入口 |
|---|---|---|---|
| home | HomePage.tsx、workbench-home.ts：工作/居家两模式、四类配置摘要、环境检测、最近操作、预览确认及步骤结果 | 两张模式卡作为主工作区，环境摘要和最近记录置于下一层，不再显示对象表或参数表 | src/pages/HomePage.tsx |
| agent-trace | AgentTracePage.tsx：来源扫描、文件/目录导入、搜索、会话范围、六分析 Tab、证据定位、报告及手动 LLM 复盘 | 左会话库，右完整分析工作区；轨迹为纵向事件线，关系为家族树，用量为独立账目表，诊断为证据卡 | src/pages/agent-trace/AgentTracePage.tsx |
| ec2 | Ec2Page.tsx、Ec2InstanceTable.tsx：租户、区域、搜索、运行状态、详情、开关机/重启/强关及追踪 | 实例矩阵直接比较机器；操作始终可发现，状态受理提示固定在列表上方 | src/pages/Ec2Page.tsx |
| net-proxy | ProxyPage.tsx：实际状态、开启关闭、代理 Profile、多选排除 Profile、规则查看、Intranet、当前与待应用值 | 顶部实际状态；左侧方案组合，右侧逐字段比较；应用在方案旁 | src/pages/net/ProxyPage.tsx |
| net-interface | NetworkPage.tsx、NetworkDiagnosticsPanel.tsx、NetworkConfigForm.tsx：网卡状态、DHCP/静态 Profile、变更预览、诊断、DNS/TCP探测、方案编辑 | 三个 Tab 分别使用状态+方案卡、诊断清单+探测表单、持久配置表单 | src/pages/net/NetworkPage.tsx |
| env | EnvPage.tsx、ProjectSessionPanel.tsx、EnvironmentScenesPanel.tsx、EnvProjectsConfigForm.tsx、EnvConfigForm.tsx：用户变量、五个 Tab、密钥、会话参数、四类场景及项目定义 | 用户页两项目紧凑并排：项目名与当前匹配先出现，变量按行显示，Profile与应用按钮同一行；宽屏首屏同时看到两项目，不缩字。窄窗按项目顺序堆叠；会话为启动配置；场景为组合编辑；项目和 Profile 分别管理定义和值 | src/pages/EnvPage.tsx |
| ports | PortsPage.tsx、PortMonitorPanel.tsx：查询、筛选、协议、刷新、风险、分页、进程身份预览、强制选项、采样与历史 | 监听页为端点治理表；监测页为采样控制和时间记录；影响预览独立承载全部监听范围 | src/pages/PortsPage.tsx |
| assets-models | ModelResourcesPage.tsx；TokenizerManagerPage；EmbeddingAssets/EmbeddingModelsPanel；model-inventory | 仓库配置＋可勾选文件清单；Tokenizer 算法与词表缓存；Embedding 模型与内存；Library 固定摘要层；本机服务与模型；库存用途标签 | src/pages/ModelResourcesPage.tsx |
| assets-images | PodmanImagesPage.tsx | 单一 Registry→OCI archive 流程；平台、请求后果、按摘要的文件层阶段 | src/pages/toolchains/PodmanImagesPage.tsx |
| assets-store | StoreAppsPage.tsx | 查询渠道、Product ID、架构、安装包与有效期；独立收藏更新基准管理 | src/pages/StoreAppsPage.tsx |
| assets-materials | MaterialsPage；ImageMaterialsPanel；LogoMaterialsPanel | 图标格＋尺寸/颜色/许可；图片画面格与独立筛选；Logo 来源、深浅版本和透明背景 | src/pages/MaterialsPage.tsx |
| toolchains-dev | DiagnosticsPage.tsx | 问题→动作在左，工具检测事实在右；原始证据与进程 PATH 折叠 | src/pages/toolchains/DiagnosticsPage.tsx |
| toolchains-install | ToolManagementPage.tsx | 工具列表；管理器、可用版本、生命周期操作；安装实例证据；操作记录 | src/pages/toolchains/ToolManagementPage.tsx |
| dll-dependencies | DllDependenciesPage.tsx；DllDependencyGraph.tsx | 原生路径附件；依赖树/关系图；诊断详情；导入、导出、PE 节区、CLR 表各自字段 | src/pages/toolchains/DllDependenciesPage.tsx |
| llm-benchmark | LlmBenchmarkPage.tsx | 测试配置；并发阶梯表、延迟与组成图、请求明细；历史报告 | src/pages/LlmBenchmarkPage.tsx |
| decision-lab | DecisionLabPage；DecisionStateEditor；DecisionQuestionEditor | 两种协议；上下文字段/文本/JSON；三种问题的不同条件编辑；Decision API 图片；结果快照 | src/pages/DecisionLabPage.tsx |
| mirrors | SourceDownloadsPage.tsx；SourcePresetPicker；CustomSourceLibrary | 软件源目录；有效地址与覆盖线索；内置/自定义镜像；修改层、预览、备份；测试 URL | src/pages/toolchains/SourceDownloadsPage.tsx |
| smart-input | VoiceInputPage.tsx；输入状态、恢复结果、输入/词典/应用规则/高级四个 Tab | 左侧快捷键与状态、恢复正文，右侧麦克风/语言/智能整理及 MMX 连接。词典搜索、术语添加删除、词语替换及应用范围/完整词匹配保留。规则进程、场景、写入方式、上下文和整理覆盖保留。高级上下文、剪贴板、阶段诊断与复制保留。 | src/pages/VoiceInputPage.tsx |
| minimax-transcribe | MiniMaxPages.tsx MiniMaxTranscribePage | 音频输入和可编辑字幕结果双区；保留 50 MB / 500 秒、全部音频扩展名、语言、文本/分段 JSON/SRT/VTT、结果来源、导出和上传用量后果。没有虚构取消 API。 | src/pages/minimax/MiniMaxPages.tsx |
| minimax-synthesize | MiniMaxPages.tsx；VoicePicker.tsx；SpeechPlayer.tsx | 文本编辑为主，声音库在输入侧；官方、收藏、自定义 ID、搜索刷新、收藏移除、0.5–2 语速和 MP3/WAV/FLAC 保留。右侧波形回放、进度、原文和保存，历史结果参数不跟随草稿。 | src/pages/minimax/MiniMaxPages.tsx |
| minimax-subscription | MiniMaxSubscriptionPage；QuotaChart.tsx 的使用合同 | 身份状态与周期/周配额图独立展示；不推测额度单位和币种；保留余额返回分支、刷新、上次查询、重置时间与接口详情，明确配额重置不等于订阅到期。 | src/pages/minimax/MiniMaxPages.tsx |
| nav | NavPage.tsx；NavConfigForm.tsx；NavSyncSettings.tsx | 本地分类链接墙，在线镜像为目录加资源卡片；分组和链接编辑独立，保留标签 URL、增删分组/链接、保存；同步页保留 raw YAML URL、0–1440 分钟、保存与保存同步。 | src/pages/NavPage.tsx |
| pdf-viewer | PdfViewerPage.tsx；PdfAnnotationList.tsx | 工具条→白纸画布+注释栏；保留打开关闭定位文件、前后页、页数、50–300% 缩放语义、索引状态、列表选择、页内高亮、内容与完整属性。Mock 高亮联动实际可点，不生成原 PDF。 | src/pages/PdfViewerPage.tsx |
| parquet-viewer | ParquetViewerPage.tsx | 文件指标及 Row group 物理布局位于顶部；数据预览、Schema、Row groups、DuckDB SQL 各自工作区。分页/已载入范围搜索/排序/CSV、媒体预览、列块编码压缩统计、SQL 表名与 5000 行截断语义保留。 | src/pages/ParquetViewerPage.tsx |
| file-base64 | FileBase64Page.tsx；Base64TextPanel.tsx | 三个工作区分别是文件→编码输出、内容→检查保存、UTF-8 双向编辑；64 MB、MIME、URL-safe、填充、32768 字符预览边界、复制完整/文本保存、剪贴板/文本导入/清空、检查元数据与文件名保留。 | src/pages/FileBase64Page.tsx |
| code-stats | CodeStatsPage.tsx；CodeStatsCharts.tsx 使用合同；CodeStatsTable.tsx | 顶部扫描条件，接着全量汇总、语言比例、可查明细。目录、ignore、隐藏文件、附加排除、取消、JSON/CSV 导出、语言/文件双视图及过滤保留。取消保留上次结果；文件明细有范围边界。 | src/pages/CodeStatsPage.tsx |
| image-gen | ImageGenPage.tsx；ImageGenSidebar、History、Preview、MaskEditor | 图像画布为中心，服务/模型/尺寸/画质/数量/背景/格式/图像输入在左，提示词在下，队列历史在右。生成/修改和 Gallery 分开；蒙版画笔/橡皮/粗细/清除/显示、返回编辑、结果翻页下载、原提示词、复用/重试/取消/输入查看、删除影响预览保留。 | src/pages/ImageGenPage.tsx |
| settings-general | 外观主题预览与即时选项；启动关闭独立表单；工具可见性独立开关目录 | 外观主题预览与即时选项；启动关闭独立表单；工具可见性独立开关目录 | src/pages/settings/SettingsSectionContent.tsx |
| settings-ai | LLM连接表单与连接状态；图像服务表单/TOML；MCP监听与鉴权、工具授权；Skill/MCP客户端接入列表 | LLM连接表单与连接状态；图像服务表单/TOML；MCP监听与鉴权、工具授权；Skill/MCP客户端接入列表 | src/pages/settings/SettingsSectionContent.tsx |
| settings-data | 容量分布、实际/兼容路径、存储迁移、缓存优化；NLP缓存迁移；下载代理；草稿恢复 | 容量分布、实际/兼容路径、存储迁移、缓存优化；NLP缓存迁移；下载代理；草稿恢复 | src/pages/settings/SettingsSectionContent.tsx |
| settings-backup | 导出配置段与双口令；导入文件/口令/方式；预览后显示恢复对照 | 导出配置段与双口令；导入文件/口令/方式；预览后显示恢复对照 | src/pages/settings/ConfigBackupSettings.tsx |
| settings-diagnostics | 检查项、环境概览、凭据存储状态；日志列表；折叠完整配置 | 检查项、环境概览、凭据存储状态；日志列表；折叠完整配置 | src/pages/settings/SettingsSectionContent.tsx |
| settings-about | 版本与检查状态；更新说明；CLI/GUI对照表 | 版本与检查状态；更新说明；CLI/GUI对照表 | src/pages/settings/SettingsSectionContent.tsx |
