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
