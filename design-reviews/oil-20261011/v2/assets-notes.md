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
