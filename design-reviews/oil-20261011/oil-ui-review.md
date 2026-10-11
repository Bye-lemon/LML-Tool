# lml-tool：oil-ui 界面审查与优化稿

日期：2026-10-11。设计北极星：**让用户先看清当前对象，再在同一工作区完成操作、核对结果。**

范围以当前 `src/lib/nav-groups.ts`、`src/main.tsx` 和 `settingsConstants.ts` 为准，排除视觉工具箱、NLP 工具箱及其内部页面。纳入 27 个主入口和 6 类设置，共 33 个入口。模型仓库中的 Tokenizer / Embedding 资产管理仍在范围内；GPT-Image 当前属于“工具”分组，因此纳入。旧资产中心、旧语音入口和配置管理子路由视为兼容或局部工作区，不重复算独立页面。

## 证据边界

现状结论来自当前工作区源码、共享组件和成文规范。现有应用开发服务器页面导航超时；已有构建产物可以补充查看工作台错误态布局，但没有 Tauri 后端，且未证明与当前源码完全一致，未取得正常业务状态的基线。故本报告是**源码证据审查与设计提案**，不能称为现有应用的完整视觉验收，也不对现有产品打分。Mock 的实际截图、动效记录、宽窄窗口检查另存于 `qa/`。Mock 内数据与服务结果均为演示，未连接 Tauri、真实账户或网络服务；网页材质只近似表达 Fluent 中性表面，不能复现原生 Mica。

## 现有设计中应保留的部分

- PageShell / ToolPageHead、Fluent 中性表面、Windows 字体与强调色方向。
- MMX 转录和合成已有输入与结果并列，不应为重新设计退回多页向导。
- 资产管理按文件或镜像层表达进度；不引入本地容器服务依赖。
- 环境诊断的问题与证据同屏；Agent 分析保留总览、轨迹、原始事件的真实范围。
- 端口结束进程已有可执行路径、全部监听端口和二次确认；优化视觉时不能删除这些信息。
- 设置保留六类目录和长表单保存入口，关键后果保持直接可见。

## 优先处理项

### UI-01：Agent 会话入口的小字与截断叠加，降低比较效率（P2，源码确认）

位置：`src/pages/agent-trace/AgentTracePage.tsx:563–590`。列表标题使用 `line-clamp-2 text-xs`，项目与模型使用 `truncate text-xs`；列表按钮没有完整标题的展示入口。选中后的详情已有标题与项目的 `title`，应保留。

影响：长会话名称相似时，用户需要先进入会话才能比较；12px 标题也低于项目高密度工具常用的 13–14px 阅读起点。这里只确认写法，未把像素级可读性当作已测结果。

优化：会话名称 14px，项目/模型/时间 13px；选中与焦点独立表达；在详情保留完整身份，必要时为列表补可聚焦的完整名称说明。Mock 用对象表展示名称、来源与状态的层级；复杂三栏轨迹布局仍需在原生应用中验收。

验收：1440px 和最小窗口下比较两条前缀相同、后半不同的长标题；键盘可获知完整名称，选中后不丢项目与模型身份。

### UI-02：备份说明混合关键后果与加密实现信息（P2，源码确认）

位置：`src/pages/settings/ConfigBackupSettings.tsx:186,196,202`。两处 lead 复述备份用途；section hint 同时说明凭据加载、Argon2id 与 AES-256-GCM。

影响：用户执行导出/恢复需要确认是否含凭据、合并或覆盖哪些配置，加密算法本身不帮助这一步决策。

优化：直接保留“备份包含凭据”和“覆盖前逐项预览影响”；算法放入安全说明的可展开详情。导出与恢复各有独立输入和动作，取消时保留已选文件与范围。

验收：首屏直接读到凭据与覆盖后果；不需要打开帮助才知道风险；低频技术解释仍可查看。

### UI-03：软件源的端点比较被截断，需保持身份就近可核对（P2，设计建议）

位置：`src/pages/toolchains/SourceDownloadsPage.tsx:421–451`。来源名有 `title`，地址为 `truncate font-mono text-xs`；点击来源后已有 SourceDetail。问题是列表比较成本，不是声称详情缺失。

优化：列表优先显示管理器、配置层和状态；选中详情直接显示完整端点与原始证据。保留现有“先检查来源，再改单层配置”的流程。Mock 让来源、配置层和状态同表比较。

验收：同域名、不同路径的端点可在选中后区分；未测试、未知、失败与成功分别显示，HTTP 测试不冒充包管理器下载成功。

### UI-04：工作台的时间、公网信息可进一步退到辅助层（P3，设计建议）

位置：`src/pages/HomePage.tsx:44–99,185–210`。公网信息与秒级时钟位于页头 actions；核心任务是看清环境并切换场景。

优化：场景与环境摘要成为首屏主对象；日期/IP 以较低权重就近保留或按需展开。Mock 为场景提供一个主动作，其余信息保持中性；未提议删除诊断所需的网络事实。

验收：三秒内能够识别当前场景与下一步动作；公网查询失败不能盖过可用的本地环境摘要。

## 两种稿件如何比较

oil-ui 稿强调对象、输入、结果的空间关系。oil-motion 稿保持相同内容与骨架，在其上展示开始、完成、失败、取消和减少动态效果。两稿是互补的设计维度，不是两套不同品牌或随机换色方案。

主要视觉规则：标题 20px、正文 14px、辅助文字 13px；控制高度 36px；中性表面与一种强调色；表格名称和数据对齐；输入与结果按可用宽度并列，窄窗口上下排列。设置限制阅读宽度。需要上传时保留独立投放范围，而不增加整页装饰容器。

## 每页优化目标

逐页表与对应源文件见 `coverage.json`；以下页面均可从 Mock 导航进入。

| 页面 | 源码 | 界面优化目标 |
|---|---|---|
| 工作台 | `src/pages/HomePage.tsx` | 保留场景主操作，收敛时钟和公网信息的视觉权重。 |
| 智能输入法 | `src/pages/VoiceInputPage.tsx` | 输入状态与快捷键置于同一主区，历史记录降为次区。 |
| 语音转录 | `src/pages/minimax/MiniMaxPages.tsx` | 左侧文件与参数，右侧文本结果；下载紧邻结果。 |
| 语音合成 | `src/pages/minimax/MiniMaxPages.tsx` | 文本输入与播放器同屏；额度信息不压过主操作。 |
| 订阅状态 | `src/pages/minimax/MiniMaxPages.tsx` | 额度、更新时间、错误分别表达，不把未知状态画成零。 |
| 模型仓库 | `src/pages/ModelResourcesPage.tsx` | 仓库输入、文件清单与缓存详情并列；进度留在文件行。 |
| 容器镜像 | `src/pages/toolchains/PodmanImagesPage.tsx` | 保持无本地容器服务流程；逐层进度与归档结果就近。 |
| 商店软件 | `src/pages/StoreAppsPage.tsx` | 查询与收藏分区；版本、依赖、渠道在结果行明确显示。 |
| 素材搜索 | `src/pages/MaterialsPage.tsx` | 检索条固定在结果上方，预览与选中分开，许可放在详情。 |
| Agent 分析 | `src/pages/agent-trace/AgentTracePage.tsx` | 会话库、轨迹和证据三段组织；选中对象持续可见。 |
| EC2 机器 | `src/pages/Ec2Page.tsx` | 实例表承担主信息，配置管理收为局部 Tab。 |
| 本地代理 | `src/pages/net/ProxyPage.tsx` | 当前系统状态与待应用方案分开；结果保留时间与作用域。 |
| 网卡配置 | `src/pages/net/NetworkPage.tsx` | 接口清单与地址、DNS 详情同屏，操作针对选中接口。 |
| 环境变量 | `src/pages/EnvPage.tsx` | 变量、项目会话与场景保持原有 Tab，PATH 独立有序编辑。 |
| 端口管理 | `src/pages/PortsPage.tsx` | 搜索与摘要固定，危险操作在行详情中，保留二次确认。 |
| 环境诊断 | `src/pages/toolchains/DiagnosticsPage.tsx` | 问题与工具证据同屏；问题点击定位到相关工具。 |
| 工具管理 | `src/pages/toolchains/ToolManagementPage.tsx` | 按安装实例比较版本和路径，动作不合并不同来源。 |
| DLL 依赖分析 | `src/pages/toolchains/DllDependenciesPage.tsx` | 输入路径与依赖树分栏，节点详情保留解析证据和未知状态。 |
| 接口压测 | `src/pages/LlmBenchmarkPage.tsx` | 参数与结果同屏，运行时保留取消和已完成请求。 |
| 决策模型试验台 | `src/pages/DecisionLabPage.tsx` | 问题和状态编辑作为输入主区，结果明确对应试验批次。 |
| 软件源与下载 | `src/pages/toolchains/SourceDownloadsPage.tsx` | 个人库与预设同屏；测试证据紧邻对应配置层。 |
| 网页导航 | `src/pages/NavPage.tsx` | 搜索与分组做主要导航，链接显示域名，编辑入口固定。 |
| PDF 注释查看器 | `src/pages/PdfViewerPage.tsx` | 文档预览为主区，注释列表为可收起辅区。 |
| Parquet 查看器 | `src/pages/ParquetViewerPage.tsx` | 结构与数据保留关联，预览限制就近显示。 |
| Base64 编解码 | `src/pages/FileBase64Page.tsx` | 输入与输出并列，方向清晰，复制和保存紧邻结果。 |
| 代码量统计 | `src/pages/CodeStatsPage.tsx` | 总量摘要与语言表同屏，目录选择不占用结果区。 |
| GPT-Image 生图 | `src/pages/ImageGenPage.tsx` | 提示词与附件一侧，结果图库另一侧，保留下载与请求状态。 |
| 通用 | `src/pages/settings/SettingsSectionContent.tsx` | 保持六类设置目录，表单阅读宽度有限制，保存入口稳定。 |
| AI 与集成 | `src/pages/settings/SettingsSectionContent.tsx` | 集成连接、权限范围与连接状态分组，错误靠近对应输入。 |
| 数据与存储 | `src/pages/settings/SettingsSectionContent.tsx` | 容量摘要与路径并列；清理单独显示影响清单。 |
| 备份与恢复 | `src/pages/settings/ConfigBackupSettings.tsx` | 导出与恢复两个区域独立，覆盖后果保持直接可见。 |
| 诊断与日志 | `src/pages/settings/SettingsSectionContent.tsx` | 检查结果和日志分区，当前失败与历史记录区分。 |
| 关于与更新 | `src/pages/settings/SettingsSectionContent.tsx` | 版本、更新动作和 CLI 对照分层，不增加营销文案。 |

## 文案减法

删除复述页面用途的固定副标题、重复主操作和实现细节占据首屏的说明。保留对象身份、状态、输入格式、适用条件与操作后果。Mock 的路由、演示声明和评审说明只属于审阅壳，不建议照搬进正式产品。`FileDropzone` 被工具标成“卡片里套卡片”，这里保留：它表达实际拖入和选择文件的操作范围，区别于外围参数面板，是功能分组而不是装饰。

## 审阅与交付

不改正式产品业务代码。当前交付是一份覆盖入口的可操作设计 Mock，并非每页全部二级操作的完整实现。文件选择检查格式与单文件；本地备注可保存、刷新读回和导出。录音、播放器、PDF、依赖树、生成图库等表达布局与状态，不执行真实业务。

代表性视觉证据：`qa/mock-home/`、`qa/mock-agent-trace/`、`qa/mock-minimax-transcribe/`、`qa/mock-ports/`、`qa/mock-settings-general/`、`qa/mock-sizes/`。动效证据：`qa/mock-motion/`。独立评审结果与验证结果见 `validation.md`。现有应用的前后截图对比和原生 Mica 验收仍未完成。
