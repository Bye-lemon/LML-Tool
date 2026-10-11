window.PAGE_INTENTS={
  "home": {
    "function": "HomePage.tsx、workbench-home.ts：工作/居家两模式、四类配置摘要、环境检测、最近操作、预览确认及步骤结果",
    "layout": "两张模式卡作为主工作区，环境摘要和最近记录置于下一层，不再显示对象表或参数表",
    "motion": "模式卡不移动；状态固定区更新；切换中锁住重复请求；失败显示对应步骤和恢复结果",
    "source": "src/pages/HomePage.tsx"
  },
  "agent-trace": {
    "function": "AgentTracePage.tsx：来源扫描、文件/目录导入、搜索、会话范围、六分析 Tab、证据定位、报告及手动 LLM 复盘",
    "layout": "左会话库，右完整分析工作区；轨迹为纵向事件线，关系为家族树，用量为独立账目表，诊断为证据卡",
    "motion": "定位操作将焦点送至目标事件并短暂强调；保留返回来源上下文；不因每次分析刷新重播整库入场",
    "source": "src/pages/agent-trace/AgentTracePage.tsx"
  },
  "ec2": {
    "function": "Ec2Page.tsx、Ec2InstanceTable.tsx：租户、区域、搜索、运行状态、详情、开关机/重启/强关及追踪",
    "layout": "实例矩阵直接比较机器；操作始终可发现，状态受理提示固定在列表上方",
    "motion": "请求受理和实际状态确认分别显示；同一实例位置稳定；超时停止自动追踪；重启不显示虚假完成",
    "source": "src/pages/Ec2Page.tsx"
  },
  "net-proxy": {
    "function": "ProxyPage.tsx：实际状态、开启关闭、代理 Profile、多选排除 Profile、规则查看、Intranet、当前与待应用值",
    "layout": "顶部实际状态；左侧方案组合，右侧逐字段比较；应用在方案旁",
    "motion": "修改选择只更新待应用值；应用反馈原位出现；保留当前实际值直到重新读取完成",
    "source": "src/pages/net/ProxyPage.tsx"
  },
  "net-interface": {
    "function": "NetworkPage.tsx、NetworkDiagnosticsPanel.tsx、NetworkConfigForm.tsx：网卡状态、DHCP/静态 Profile、变更预览、诊断、DNS/TCP探测、方案编辑",
    "layout": "三个 Tab 分别使用状态+方案卡、诊断清单+探测表单、持久配置表单",
    "motion": "网络状态与操作状态不混淆；变更确认展现前后差异；DNS/TCP探测由用户发起，保留上次结果",
    "source": "src/pages/net/NetworkPage.tsx"
  },
  "env": {
    "function": "EnvPage.tsx、ProjectSessionPanel.tsx、EnvironmentScenesPanel.tsx、EnvProjectsConfigForm.tsx、EnvConfigForm.tsx：用户变量、五个 Tab、密钥、会话参数、四类场景及项目定义",
    "layout": "用户页两项目紧凑并排：项目名与当前匹配先出现，变量按行显示，Profile与应用按钮同一行；宽屏首屏同时看到两项目，不缩字。窄窗按项目顺序堆叠；会话为启动配置；场景为组合编辑；项目和 Profile 分别管理定义和值",
    "motion": "项目/Profile身份稳定；隐藏密钥不随过渡闪现；会话预览后启动；用户变量生效条件直接保留",
    "source": "src/pages/EnvPage.tsx"
  },
  "ports": {
    "function": "PortsPage.tsx、PortMonitorPanel.tsx：查询、筛选、协议、刷新、风险、分页、进程身份预览、强制选项、采样与历史",
    "layout": "监听页为端点治理表；监测页为采样控制和时间记录；影响预览独立承载全部监听范围",
    "motion": "刷新保持监听身份和滚动位置；变化记录只对新增条目轻淡入；失败不生成“消失”事件；暂停/离开停止采样",
    "source": "src/pages/PortsPage.tsx"
  },
  "assets-models": {
    "function": "ModelResourcesPage.tsx；TokenizerManagerPage；EmbeddingAssets/EmbeddingModelsPanel；model-inventory",
    "layout": "仓库配置＋可勾选文件清单；Tokenizer 算法与词表缓存；Embedding 模型与内存；Library 固定摘要层；本机服务与模型；库存用途标签",
    "motion": "文件下载仅更新对应行；切换来源清空过期清单；缓存删除先影响预览",
    "source": "src/pages/ModelResourcesPage.tsx"
  },
  "assets-images": {
    "function": "PodmanImagesPage.tsx",
    "layout": "单一 Registry→OCI archive 流程；平台、请求后果、按摘要的文件层阶段",
    "motion": "行内阶段和校验更新；取消保留结果说明；不弹跳，不模拟容器启动",
    "source": "src/pages/toolchains/PodmanImagesPage.tsx"
  },
  "assets-store": {
    "function": "StoreAppsPage.tsx",
    "layout": "查询渠道、Product ID、架构、安装包与有效期；独立收藏更新基准管理",
    "motion": "查询替换结果；收藏检查逐项状态，无列表重排",
    "source": "src/pages/StoreAppsPage.tsx"
  },
  "assets-materials": {
    "function": "MaterialsPage；ImageMaterialsPanel；LogoMaterialsPanel",
    "layout": "图标格＋尺寸/颜色/许可；图片画面格与独立筛选；Logo 来源、深浅版本和透明背景",
    "motion": "预览淡入、选择边界稳定；批量导出逐项进度；不做卡片上浮",
    "source": "src/pages/MaterialsPage.tsx"
  },
  "toolchains-dev": {
    "function": "DiagnosticsPage.tsx",
    "layout": "问题→动作在左，工具检测事实在右；原始证据与进程 PATH 折叠",
    "motion": "重新检测仅更新检测区域；未知/可选未安装不显示成功动画",
    "source": "src/pages/toolchains/DiagnosticsPage.tsx"
  },
  "toolchains-install": {
    "function": "ToolManagementPage.tsx",
    "layout": "工具列表；管理器、可用版本、生命周期操作；安装实例证据；操作记录",
    "motion": "操作计划前置；执行状态固定位置；管理器切换重置失效目标",
    "source": "src/pages/toolchains/ToolManagementPage.tsx"
  },
  "dll-dependencies": {
    "function": "DllDependenciesPage.tsx；DllDependencyGraph.tsx",
    "layout": "原生路径附件；依赖树/关系图；诊断详情；导入、导出、PE 节区、CLR 表各自字段",
    "motion": "展开树只影响分支；选择模块保留表格位置；图与列表切换不用镜头动画",
    "source": "src/pages/toolchains/DllDependenciesPage.tsx"
  },
  "llm-benchmark": {
    "function": "LlmBenchmarkPage.tsx",
    "layout": "测试配置；并发阶梯表、延迟与组成图、请求明细；历史报告",
    "motion": "正式请求进度独立于预热；流式结果原位更新；停止后结果保留",
    "source": "src/pages/LlmBenchmarkPage.tsx"
  },
  "decision-lab": {
    "function": "DecisionLabPage；DecisionStateEditor；DecisionQuestionEditor",
    "layout": "两种协议；上下文字段/文本/JSON；三种问题的不同条件编辑；Decision API 图片；结果快照",
    "motion": "等待状态固定；取消阻断旧响应；输入编辑不改变结果快照",
    "source": "src/pages/DecisionLabPage.tsx"
  },
  "mirrors": {
    "function": "SourceDownloadsPage.tsx；SourcePresetPicker；CustomSourceLibrary",
    "layout": "软件源目录；有效地址与覆盖线索；内置/自定义镜像；修改层、预览、备份；测试 URL",
    "motion": "先预览配置变化；测试状态仅在网络测试区；配置来源保持可追溯",
    "source": "src/pages/toolchains/SourceDownloadsPage.tsx"
  },
  "smart-input": {
    "function": "VoiceInputPage.tsx；输入状态、恢复结果、输入/词典/应用规则/高级四个 Tab",
    "layout": "左侧快捷键与状态、恢复正文，右侧麦克风/语言/智能整理及 MMX 连接。词典搜索、术语添加删除、词语替换及应用范围/完整词匹配保留。规则进程、场景、写入方式、上下文和整理覆盖保留。高级上下文、剪贴板、阶段诊断与复制保留。",
    "motion": "按住、松开、转写、回填分阶段；恢复正文独立保留，取消不覆盖已完成结果。",
    "source": "src/pages/VoiceInputPage.tsx"
  },
  "minimax-transcribe": {
    "function": "MiniMaxPages.tsx MiniMaxTranscribePage",
    "layout": "音频输入和可编辑字幕结果双区；保留 50 MB / 500 秒、全部音频扩展名、语言、文本/分段 JSON/SRT/VTT、结果来源、导出和上传用量后果。没有虚构取消 API。",
    "motion": "提交后固定上传与转录状态；字幕格式切换保留来源和当前编辑，不虚构取消 API。",
    "source": "src/pages/minimax/MiniMaxPages.tsx"
  },
  "minimax-synthesize": {
    "function": "MiniMaxPages.tsx；VoicePicker.tsx；SpeechPlayer.tsx",
    "layout": "文本编辑为主，声音库在输入侧；官方、收藏、自定义 ID、搜索刷新、收藏移除、0.5–2 语速和 MP3/WAV/FLAC 保留。右侧波形回放、进度、原文和保存，历史结果参数不跟随草稿。",
    "motion": "生成状态在播放器原位替换；播放进度与定位同步；历史原文不随草稿改变。",
    "source": "src/pages/minimax/MiniMaxPages.tsx"
  },
  "minimax-subscription": {
    "function": "MiniMaxSubscriptionPage；QuotaChart.tsx 的使用合同",
    "layout": "身份状态与周期/周配额图独立展示；不推测额度单位和币种；保留余额返回分支、刷新、上次查询、重置时间与接口详情，明确配额重置不等于订阅到期。",
    "motion": "刷新保留上次更新时间和用量；未知数据不画成零；不播放额度庆祝动画。",
    "source": "src/pages/minimax/MiniMaxPages.tsx"
  },
  "nav": {
    "function": "NavPage.tsx；NavConfigForm.tsx；NavSyncSettings.tsx",
    "layout": "本地分类链接墙，在线镜像为目录加资源卡片；分组和链接编辑独立，保留标签 URL、增删分组/链接、保存；同步页保留 raw YAML URL、0–1440 分钟、保存与保存同步。",
    "motion": "搜索和分组只过滤资源墙；编辑和同步状态留在对应工作区。",
    "source": "src/pages/NavPage.tsx"
  },
  "pdf-viewer": {
    "function": "PdfViewerPage.tsx；PdfAnnotationList.tsx",
    "layout": "工具条→白纸画布+注释栏；保留打开关闭定位文件、前后页、页数、50–300% 缩放语义、索引状态、列表选择、页内高亮、内容与完整属性。Mock 高亮联动实际可点，不生成原 PDF。",
    "motion": "选择注释同步页码和高亮；缩放以纸张为中心，保持选中批注可见。",
    "source": "src/pages/PdfViewerPage.tsx"
  },
  "parquet-viewer": {
    "function": "ParquetViewerPage.tsx",
    "layout": "文件指标及 Row group 物理布局位于顶部；数据预览、Schema、Row groups、DuckDB SQL 各自工作区。分页/已载入范围搜索/排序/CSV、媒体预览、列块编码压缩统计、SQL 表名与 5000 行截断语义保留。",
    "motion": "分页、排序和 SQL 状态只更新数据网格；结构与 Row group 选择身份稳定。",
    "source": "src/pages/ParquetViewerPage.tsx"
  },
  "file-base64": {
    "function": "FileBase64Page.tsx；Base64TextPanel.tsx",
    "layout": "三个工作区分别是文件→编码输出、内容→检查保存、UTF-8 双向编辑；64 MB、MIME、URL-safe、填充、32768 字符预览边界、复制完整/文本保存、剪贴板/文本导入/清空、检查元数据与文件名保留。",
    "motion": "方向切换显示对应输入类型；转换后原位替换输出，预览截断边界直接显示。",
    "source": "src/pages/FileBase64Page.tsx"
  },
  "code-stats": {
    "function": "CodeStatsPage.tsx；CodeStatsCharts.tsx 使用合同；CodeStatsTable.tsx",
    "layout": "顶部扫描条件，接着全量汇总、语言比例、可查明细。目录、ignore、隐藏文件、附加排除、取消、JSON/CSV 导出、语言/文件双视图及过滤保留。取消保留上次结果；文件明细有范围边界。",
    "motion": "扫描进度固定；语言和文件明细共享结果身份；取消保留上次完整报告。",
    "source": "src/pages/CodeStatsPage.tsx"
  },
  "image-gen": {
    "function": "ImageGenPage.tsx；ImageGenSidebar、History、Preview、MaskEditor",
    "layout": "图像画布为中心，服务/模型/尺寸/画质/数量/背景/格式/图像输入在左，提示词在下，队列历史在右。生成/修改和 Gallery 分开；蒙版画笔/橡皮/粗细/清除/显示、返回编辑、结果翻页下载、原提示词、复用/重试/取消/输入查看、删除影响预览保留。",
    "motion": "草稿画布、蒙版编辑和队列状态互不覆盖；取消只影响对应任务；结果原位替换。",
    "source": "src/pages/ImageGenPage.tsx"
  },
  "settings-general": {
    "function": "外观主题预览与即时选项；启动关闭独立表单；工具可见性独立开关目录",
    "layout": "外观主题预览与即时选项；启动关闭独立表单；工具可见性独立开关目录",
    "motion": "主题直接替换；自启动联动最小化可用状态；保存反馈留在当前子页",
    "source": "src/pages/settings/SettingsSectionContent.tsx"
  },
  "settings-ai": {
    "function": "LLM连接表单与连接状态；图像服务表单/TOML；MCP监听与鉴权、工具授权；Skill/MCP客户端接入列表",
    "layout": "LLM连接表单与连接状态；图像服务表单/TOML；MCP监听与鉴权、工具授权；Skill/MCP客户端接入列表",
    "motion": "测试与保存状态分开；每客户端保留行位置；更换Token直接显示重集成后果",
    "source": "src/pages/settings/SettingsSectionContent.tsx"
  },
  "settings-data": {
    "function": "容量分布、实际/兼容路径、存储迁移、缓存优化；NLP缓存迁移；下载代理；草稿恢复",
    "layout": "容量分布、实际/兼容路径、存储迁移、缓存优化；NLP缓存迁移；下载代理；草稿恢复",
    "motion": "影响预览不移动路径；迁移阶段固定位置；下载代理只影响新下载；关闭草稿先确认",
    "source": "src/pages/settings/SettingsSectionContent.tsx"
  },
  "settings-backup": {
    "function": "导出配置段与双口令；导入文件/口令/方式；预览后显示恢复对照",
    "layout": "导出配置段与双口令；导入文件/口令/方式；预览后显示恢复对照",
    "motion": "两任务独立反馈；先预览后恢复；凭据和覆盖后果直接可见",
    "source": "src/pages/settings/ConfigBackupSettings.tsx"
  },
  "settings-diagnostics": {
    "function": "检查项、环境概览、凭据存储状态；日志列表；折叠完整配置",
    "layout": "检查项、环境概览、凭据存储状态；日志列表；折叠完整配置",
    "motion": "刷新保持检查项位置；错误在项目旁；日志历史和本次任务分开",
    "source": "src/pages/settings/SettingsSectionContent.tsx"
  },
  "settings-about": {
    "function": "版本与检查状态；更新说明；CLI/GUI对照表",
    "layout": "版本与检查状态；更新说明；CLI/GUI对照表",
    "motion": "检查、下载、安装分阶段；无更新前不显示成功或安装按钮",
    "source": "src/pages/settings/SettingsSectionContent.tsx"
  }
};
window.REVIEW_MCP_CATALOG=[{"id": "ec2", "label": "EC2", "tools": [{"id": "ec2_list_tenants", "name": "列租户", "description": "列出配置中的租户，用于后续指定 tenant_id"}, {"id": "ec2_list_instances", "name": "列实例", "description": "列出指定租户下的实例状态、类型、IP"}, {"id": "ec2_start_instance", "name": "开机", "description": "启动指定 EC2 实例"}, {"id": "ec2_stop_instance", "name": "关机", "description": "停止实例，可选强制"}, {"id": "ec2_reboot_instance", "name": "重启", "description": "重启指定 EC2 实例"}]}, {"id": "network", "label": "网卡", "tools": [{"id": "network_list_interfaces", "name": "列网卡", "description": "本机网卡接口名称列表"}, {"id": "network_list_profiles", "name": "列 profile", "description": "网络配置 profile（config.toml [network]）"}, {"id": "network_apply_profile", "name": "应用 profile", "description": "应用指定 profile 到指定网卡"}]}, {"id": "proxy", "label": "代理", "tools": [{"id": "proxy_list_profiles", "name": "列 profile", "description": "代理配置 profile（config.toml [proxy]）"}, {"id": "proxy_apply", "name": "应用代理", "description": "应用指定代理与排除 profile（Windows）"}, {"id": "proxy_disable", "name": "关闭代理", "description": "关闭系统代理"}, {"id": "proxy_get_state", "name": "当前状态", "description": "获取当前系统代理状态"}]}, {"id": "env", "label": "环境变量", "tools": [{"id": "env_list_profiles", "name": "列 profile", "description": "列出各包管理器的环境变量 profile（config.toml [env]）"}, {"id": "env_get_state", "name": "当前状态", "description": "获取各管理器当前生效的环境变量状态"}, {"id": "env_apply_profile", "name": "应用 profile", "description": "将指定 profile 写入 Windows 用户环境变量"}]}, {"id": "toolchain", "label": "工具链", "tools": [{"id": "toolchain_node_detect", "name": "检测 Node 生态", "description": "检测 node/npm/pnpm 版本与 npm registry 溯源"}, {"id": "toolchain_python_detect", "name": "检测 Python 生态", "description": "检测 python/pip/uv 与 PyPI 镜像溯源"}, {"id": "toolchain_bun_detect", "name": "检测 Bun 生态", "description": "检测 bun/bunx 版本与 registry 溯源"}, {"id": "toolchain_git_detect", "name": "检测 Git 工具链", "description": "检测 git/gh 版本、身份与 SSH 公钥"}, {"id": "toolchain_install", "name": "安装工具", "description": "白名单安装 pnpm/corepack/uv（需 confirm: true）"}, {"id": "toolchain_nvm_list", "name": "nvm 列表", "description": "列出 nvm-windows 已安装 Node 版本与当前版本"}, {"id": "toolchain_nvm_use", "name": "nvm 切换", "description": "受控执行 nvm use（需 confirm: true）"}]}, {"id": "mirrors", "label": "镜像", "tools": [{"id": "mirrors_scan", "name": "扫描镜像", "description": "聚合各生态当前镜像与漂移状态"}, {"id": "mirrors_config_status", "name": "配置完整性", "description": "检测 config.toml 镜像相关段是否齐全"}, {"id": "mirrors_apply_preset", "name": "应用 preset", "description": "应用镜像 preset（env/file/both）"}, {"id": "mirrors_list_backups", "name": "列出备份", "description": "列出 ~/.lml-tool/backups 中的镜像配置备份"}, {"id": "mirrors_restore_backup", "name": "恢复备份", "description": "从 ~/.lml-tool/backups 恢复配置文件"}]}];