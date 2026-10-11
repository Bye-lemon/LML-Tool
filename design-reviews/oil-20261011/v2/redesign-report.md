# 第二版：按现有功能逐页重做

本轮修正上一版主体同构的问题。只共享导航、标题、控件和 Windows Fluent 视觉，33 个入口各有独立 renderer，各局部工作区提供不同内容。


# 系统与工作台逐页重设计

本稿逐页读取当前源码及关键子组件。示例值为审阅数据，不发起 Windows 操作或云端请求。共享标题、控件和 Fluent 色彩；页面主体按真实任务分开。

| 页面 | 已核对功能与来源 | 页面结构 | 状态和动效 |
|---|---|---|---|
| 工作台 | HomePage.tsx、workbench-home.ts：工作/居家两模式、四类配置摘要、环境检测、最近操作、预览确认及步骤结果 | 两张模式卡作为主工作区，环境摘要和最近记录置于下一层，不再显示对象表或参数表 | 模式卡不移动；状态固定区更新；切换中锁住重复请求；失败显示对应步骤和恢复结果 |
| Agent 分析 | AgentTracePage.tsx：来源扫描、文件/目录导入、搜索、会话范围、六分析 Tab、证据定位、报告及手动 LLM 复盘 | 左会话库，右完整分析工作区；轨迹为纵向事件线，关系为家族树，用量为独立账目表，诊断为证据卡 | 定位操作将焦点送至目标事件并短暂强调；保留返回来源上下文；不因每次分析刷新重播整库入场 |
| EC2 | Ec2Page.tsx、Ec2InstanceTable.tsx：租户、区域、搜索、运行状态、详情、开关机/重启/强关及追踪 | 实例矩阵直接比较机器；操作始终可发现，状态受理提示固定在列表上方 | 请求受理和实际状态确认分别显示；同一实例位置稳定；超时停止自动追踪；重启不显示虚假完成 |
| 本地代理 | ProxyPage.tsx：实际状态、开启关闭、代理 Profile、多选排除 Profile、规则查看、Intranet、当前与待应用值 | 顶部实际状态；左侧方案组合，右侧逐字段比较；应用在方案旁 | 修改选择只更新待应用值；应用反馈原位出现；保留当前实际值直到重新读取完成 |
| 网卡配置 | NetworkPage.tsx、NetworkDiagnosticsPanel.tsx、NetworkConfigForm.tsx：网卡状态、DHCP/静态 Profile、变更预览、诊断、DNS/TCP探测、方案编辑 | 三个 Tab 分别使用状态+方案卡、诊断清单+探测表单、持久配置表单 | 网络状态与操作状态不混淆；变更确认展现前后差异；DNS/TCP探测由用户发起，保留上次结果 |
| 环境变量 | EnvPage.tsx、ProjectSessionPanel.tsx、EnvironmentScenesPanel.tsx、EnvProjectsConfigForm.tsx、EnvConfigForm.tsx：用户变量、五个 Tab、密钥、会话参数、四类场景及项目定义 | 用户页两项目紧凑并排：项目名与当前匹配先出现，变量按行显示，Profile与应用按钮同一行；宽屏首屏同时看到两项目，不缩字。窄窗按项目顺序堆叠；会话为启动配置；场景为组合编辑；项目和 Profile 分别管理定义和值 | 项目/Profile身份稳定；隐藏密钥不随过渡闪现；会话预览后启动；用户变量生效条件直接保留 |
| 端口管理 | PortsPage.tsx、PortMonitorPanel.tsx：查询、筛选、协议、刷新、风险、分页、进程身份预览、强制选项、采样与历史 | 监听页为端点治理表；监测页为采样控制和时间记录；影响预览独立承载全部监听范围 | 刷新保持监听身份和滚动位置；变化记录只对新增条目轻淡入；失败不生成“消失”事件；暂停/离开停止采样 |

所有通用 `act` 是 Mock 操作回执。标为“预览/确认”的操作仍需在正式实现中按当前源码的令牌和身份规则执行。本稿布局演示不改变后端契约，不把截屏展示视为原生桌面验收。


# 资产与开发工具逐页重做

所有数值、文件、检测状态均为审阅用模拟数据。共享视觉控件不代替各页业务布局。

| 页面 | 实际功能证据 | 独立工作区设计 | 动效处理 |
|---|---|---|---|
| 模型资源 | ModelResourcesPage.tsx；TokenizerManagerPage；EmbeddingAssets/EmbeddingModelsPanel；model-inventory | 仓库配置＋可勾选文件清单；Tokenizer 算法与词表缓存；Embedding 模型与内存；Library 固定摘要层；本机服务与模型；库存用途标签 | 文件下载仅更新对应行；切换来源清空过期清单；缓存删除先影响预览 |
| 容器镜像 | PodmanImagesPage.tsx | 单一 Registry→OCI archive 流程；平台、请求后果、按摘要的文件层阶段 | 行内阶段和校验更新；取消保留结果说明；不弹跳，不模拟容器启动 |
| 商店应用 | StoreAppsPage.tsx | 查询渠道、Product ID、架构、安装包与有效期；独立收藏更新基准管理 | 查询替换结果；收藏检查逐项状态，无列表重排 |
| 素材搜索 | MaterialsPage；ImageMaterialsPanel；LogoMaterialsPanel | 图标格＋尺寸/颜色/许可；图片画面格与独立筛选；Logo 来源、深浅版本和透明背景 | 预览淡入、选择边界稳定；批量导出逐项进度；不做卡片上浮 |
| 环境诊断 | DiagnosticsPage.tsx | 问题→动作在左，工具检测事实在右；原始证据与进程 PATH 折叠 | 重新检测仅更新检测区域；未知/可选未安装不显示成功动画 |
| 工具管理 | ToolManagementPage.tsx | 工具列表；管理器、可用版本、生命周期操作；安装实例证据；操作记录 | 操作计划前置；执行状态固定位置；管理器切换重置失效目标 |
| DLL 静态分析 | DllDependenciesPage.tsx；DllDependencyGraph.tsx | 原生路径附件；依赖树/关系图；诊断详情；导入、导出、PE 节区、CLR 表各自字段 | 展开树只影响分支；选择模块保留表格位置；图与列表切换不用镜头动画 |
| 接口压测 | LlmBenchmarkPage.tsx | 测试配置；并发阶梯表、延迟与组成图、请求明细；历史报告 | 正式请求进度独立于预热；流式结果原位更新；停止后结果保留 |
| 决策模型试验台 | DecisionLabPage；DecisionStateEditor；DecisionQuestionEditor | 两种协议；上下文字段/文本/JSON；三种问题的不同条件编辑；Decision API 图片；结果快照 | 等待状态固定；取消阻断旧响应；输入编辑不改变结果快照 |
| 软件源与下载 | SourceDownloadsPage.tsx；SourcePresetPicker；CustomSourceLibrary | 软件源目录；有效地址与覆盖线索；内置/自定义镜像；修改层、预览、备份；测试 URL | 先预览配置变化；测试状态仅在网络测试区；配置来源保持可追溯 |

本轮保留现有实际 Tab 和流程，针对任务结构组织内容。工具管理原实现中实例和历史为弹窗，Mock 将它们作为工作区内可切换面板，便于比较且不增加业务能力。Embedding 独立子工作区来自已有模型用途，不额外新增资产类别。CLR 仅托管模块可用，Mock 明示托管样例条件。图库色块和 Logo 文字是构图占位，不声称实际素材下载。


# 通用工具与 MiniMax：功能驱动的重做

本模块只交付审阅 Mock。真实系统调用、外部上传、文件保存和配额查询均未执行。读过各页面完整源码，以及下面列出的关键子组件；没有把这些页面套入统一的参数、表格、结果模板。

| 页面 | 源码功能证据 | 重做结构与功能映射 |
|---|---|---|
| smart-input | VoiceInputPage.tsx；输入状态、恢复结果、输入/词典/应用规则/高级四个 Tab | 左侧快捷键与状态、恢复正文，右侧麦克风/语言/智能整理及 MMX 连接。词典搜索、术语添加删除、词语替换及应用范围/完整词匹配保留。规则进程、场景、写入方式、上下文和整理覆盖保留。高级上下文、剪贴板、阶段诊断与复制保留。 |
| minimax-transcribe | MiniMaxPages.tsx MiniMaxTranscribePage | 音频输入和可编辑字幕结果双区；保留 50 MB / 500 秒、全部音频扩展名、语言、文本/分段 JSON/SRT/VTT、结果来源、导出和上传用量后果。没有虚构取消 API。 |
| minimax-synthesize | MiniMaxPages.tsx；VoicePicker.tsx；SpeechPlayer.tsx | 文本编辑为主，声音库在输入侧；官方、收藏、自定义 ID、搜索刷新、收藏移除、0.5–2 语速和 MP3/WAV/FLAC 保留。右侧波形回放、进度、原文和保存，历史结果参数不跟随草稿。 |
| minimax-subscription | MiniMaxSubscriptionPage；QuotaChart.tsx 的使用合同 | 身份状态与周期/周配额图独立展示；不推测额度单位和币种；保留余额返回分支、刷新、上次查询、重置时间与接口详情，明确配额重置不等于订阅到期。 |
| nav | NavPage.tsx；NavConfigForm.tsx；NavSyncSettings.tsx | 本地分类链接墙，在线镜像为目录加资源卡片；分组和链接编辑独立，保留标签 URL、增删分组/链接、保存；同步页保留 raw YAML URL、0–1440 分钟、保存与保存同步。 |
| pdf-viewer | PdfViewerPage.tsx；PdfAnnotationList.tsx | 工具条→白纸画布+注释栏；保留打开关闭定位文件、前后页、页数、50–300% 缩放语义、索引状态、列表选择、页内高亮、内容与完整属性。Mock 高亮联动实际可点，不生成原 PDF。 |
| parquet-viewer | ParquetViewerPage.tsx | 文件指标及 Row group 物理布局位于顶部；数据预览、Schema、Row groups、DuckDB SQL 各自工作区。分页/已载入范围搜索/排序/CSV、媒体预览、列块编码压缩统计、SQL 表名与 5000 行截断语义保留。 |
| file-base64 | FileBase64Page.tsx；Base64TextPanel.tsx | 三个工作区分别是文件→编码输出、内容→检查保存、UTF-8 双向编辑；64 MB、MIME、URL-safe、填充、32768 字符预览边界、复制完整/文本保存、剪贴板/文本导入/清空、检查元数据与文件名保留。 |
| code-stats | CodeStatsPage.tsx；CodeStatsCharts.tsx 使用合同；CodeStatsTable.tsx | 顶部扫描条件，接着全量汇总、语言比例、可查明细。目录、ignore、隐藏文件、附加排除、取消、JSON/CSV 导出、语言/文件双视图及过滤保留。取消保留上次结果；文件明细有范围边界。 |
| image-gen | ImageGenPage.tsx；ImageGenSidebar、History、Preview、MaskEditor | 图像画布为中心，服务/模型/尺寸/画质/数量/背景/格式/图像输入在左，提示词在下，队列历史在右。生成/修改和 Gallery 分开；蒙版画笔/橡皮/粗细/清除/显示、返回编辑、结果翻页下载、原提示词、复用/重试/取消/输入查看、删除影响预览保留。 |

## 设计与动效决策

- 输入法使用状态阶段而非可视化仪表盘；不会把声音识别界面与音频合成界面混用。
- 转录结果按导出格式编辑；合成结果按历史文本及声音回放；订阅只查看账户状态。
- PDF 保持纸张阅读空间；Parquet 保持表结构与物理文件结构；Base64 保持转换方向；代码统计保持度量和明细；生图保持画布、草稿和队列。
- 调整窗口时各工作区才转成上下结构；保留页面的内容次序与任务身份。
- 页面控件动作只模拟反馈；导航局部 Tab 和词典搜索可工作。没有把按钮存在误报为正式后端功能验收。
- 音频波形、文档内容、图像和统计数值为明确标注的 Mock。生图是 CSS 示意图，不是生成服务结果。

## 尚需完整实现和验收

本稿重点验证布局与功能映射。模拟操作反馈由共享运行时负责；真实播放、文件解析、服务器任务、系统输入法写入以及数据准确性须在正式开发与原生验收阶段完成。


## 生图首屏复核后的调整

- 独立复核发现 1440×900 时，左侧长参数列表将提示词和生成按钮推到首屏以外。已将生成模式重排为参数、提示词与当前结果、队列三个工作区。
- 中部提示词直接位于结果上方，加入生图队列按钮紧邻输入；模型、尺寸、画质和数量保留首屏，背景/格式及可选参考图折叠。
- 参数栏与队列各自限定视口高度并独立滚动。中部也有独立滚动边界，避免低频提示词详情扩张整个页面。
- 修改模式的原图、蒙版工具和提示词，以及 Gallery 功能均保留。本次仅重排生成模式及队列高度，没有通过缩小字体解决首屏问题。


# 设置：逐页功能映射与设计依据

读取 SettingsSectionContent.tsx 及全部对应子组件。设置没有统一保存语义：外观、工具可见性即时生效；启动、LLM、MCP、下载代理需要各自保存；备份、迁移和诊断按任务执行。

|入口|现有功能及本稿结构|动效与状态|
|---|---|---|
|通用|外观主题预览与即时选项；启动关闭独立表单；工具可见性独立开关目录|主题直接替换；自启动联动最小化可用状态；保存反馈留在当前子页|
|AI 与集成|LLM连接表单与连接状态；图像服务表单/TOML；MCP监听与鉴权、工具授权；Skill/MCP客户端接入列表|测试与保存状态分开；每客户端保留行位置；更换Token直接显示重集成后果|
|数据与存储|容量分布、实际/兼容路径、存储迁移、缓存优化；NLP缓存迁移；下载代理；草稿恢复|影响预览不移动路径；迁移阶段固定位置；下载代理只影响新下载；关闭草稿先确认|
|备份与恢复|导出配置段与双口令；导入文件/口令/方式；预览后显示恢复对照|两任务独立反馈；先预览后恢复；凭据和覆盖后果直接可见|
|诊断与日志|检查项、环境概览、凭据存储状态；日志列表；折叠完整配置|刷新保持检查项位置；错误在项目旁；日志历史和本次任务分开|
|关于与更新|版本与检查状态；更新说明；CLI/GUI对照表|检查、下载、安装分阶段；无更新前不显示成功或安装按钮|

源码：src/pages/settings/{AppearanceSettings,GeneralSettings,FeatureToggle,LlmSettings,McpSettings,AgentIntegrationSettings,StorageSettings,NlpCacheSettings,NetworkProxySettings,ConfigBackupSettings,HealthCheckSettings,ActivityLogSettings,CliParitySettings,ConfigEditorPanel}.tsx；src/components/settings/{AppUpdateSection,WorkspaceRecoverySettings}.tsx。

Mock 中表单可编辑，Tab 有独立内容，主题、自启动联动、代理地址显示和工具搜索可操作。外部服务、文件授权、存储迁移、凭据写入和真实更新未接入。容量、日志和检查对象为展示布局的模拟记录；不表示实际本机状态。

