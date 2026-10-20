# Pacer 接入范围

使用 `@tanstack/pacer` 0.23.1 的无框架核心。React 组件通过 Effect 创建调度并在清理时取消，原有 AbortSignal、请求版本及过期结果检查保持有效。当前没有需要 Pacer 状态订阅的界面，因此不再引入 React adapter。

## 已迁移

| 场景 | 入口 | 策略 |
| --- | --- | --- |
| 素材搜索 | MaterialsPage、LogoMaterialsPanel | 原 300 / 250 ms 输入防抖，切页与卸载取消 |
| NLP 输入计算 | NlpPage、TokenizerComparison、TextDiffPage | 原 250 / 300 / 250 ms 防抖，保留过期响应屏障 |
| 图像与字体预览 | LookScannedPage、FontLabPage、useDeferredImagePreview、useVisualPipelinePreview | 原 120 ms 或可配置防抖，保留 Worker 取消与 rAF 绘制 |
| Base64 检查 | FileBase64Page | 原 280 ms 防抖，导入、清空与卸载取消，保留版本检查 |
| 工作区恢复 | workspace-recovery | 400 ms 尾沿防抖；pagehide、隐藏、任务变化仍立即保存 |
| Embedding 实验草稿 | nlp-embedding-experiments | 500 ms 尾沿防抖；显式 flush 保留原串行写入队列 |
| MMX 会话保存 | minimax-chat | 450 ms 首次事件固定期限批处理；持续流式输入仍周期保存，结束立即保存，原串行写入保留 |
| MMX 流式视图 | minimax-chat | 正文和思考通知合并到 40 ms；内存 snapshot 每次同步更新，工具变化及完成、失败等状态立即通知，停止 flush |
| Windows 任务栏进度 | desktop-tasks | 100 ms 首次事件固定期限批处理，读取最新状态，保留串行原生调用 |

固定期限批处理只保存一个待处理信号，数据仍由业务状态持有，避免为每个进度事件保留重复快照。

## 保留现有机制

- 周期采样与轮询：EC2 跟踪、端口监控、任务中心、代码统计、图片历史、Tokenizer benchmark、桌面目标、Agent Trace 外部状态。这些是有明确周期的数据采集，而非调用密度控制。
- 超时与资源生命周期：Worker、字体引擎、向量投影、Unicode 数据集、Embedding session、OpenCV 初始化，以及原生 watch 重试。保留任务失败与资源释放语义。
- 视觉、焦点与播放时钟：rAF 焦点恢复、预览导航、Agent Trace 回放、语音录制计时、首页时钟。Pacer 不替代动画与时钟。
- 一次延迟与调度让步：下载 URL 释放、状态通知自动消失、PDF / CV 循环让步和 RouteAccessibility。无需增加调度抽象。
- 独立导出的 HTML 回放器继续自包含，不引入运行时 npm 依赖。

## 接入约定

输入防抖使用 `scheduleDebounced` 并保留独立的进行中任务取消协议。连续进度与保存检查点使用固定期限批处理，不能改成等待静默的保存。正文节流只改变视图通知频率，不丢片段、不延迟业务状态、不改变持久化顺序。

Pacer API 依据官方 [Debouncing](https://tanstack.com/pacer/latest/docs/guides/debouncing)、[Throttling](https://tanstack.com/pacer/latest/docs/guides/throttling) 文档及安装包类型和实现核对。

## 本轮验证

- 主 Agent 检查了取消、固定首次期限、串行写入与流式通知路径。
- 核心回归 6 个文件、22 项测试已有两轮全部通过，覆盖工作区恢复、Embedding 保存、MMX 会话、任务栏进度以及新增调度与流式集成测试。
- 使用实际控制器源码另行完成了无测试工作进程的 Node 检查：同步快照、通知合并、连续生成检查点、即时工具通知、失败保留最后正文和最终持久化均通过。
- 修改的生产文件、共享封装和新增测试通过 ESLint；生产文件通过 React Compiler lint。
- 重复验收受到 Vitest 工作线程/子进程启动超时影响，不能报告连续三轮通过；启动超时时没有执行断言，不计作业务测试失败或通过。
- 全工程类型检查曾因并行修改的 Agent Trace 文件未使用变量失败；不把该次检查报告为通过。
- 未进行真实 MMX 网络调用、原生任务栏效果和完整桌面发布验收。
