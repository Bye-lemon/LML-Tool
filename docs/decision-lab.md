# 决策模型试验台

入口：开发 → 决策模型试验台，路由 `/tools/decision-lab`。

按 TypeSafe 官方 HTTP 契约发送 `model`、`state`、`questions`，通过 Rust 后端执行一次 POST，不自动重试、不跟随重定向。默认完整地址为 `https://api.typesafe.ai/v1/systemone`，可改为提供相同请求与响应结构的兼容 API 完整地址。不会追加路径或转换 Chat Completions 协议。模型 ID 以服务商实际提供的名称为准，认证采用可选 Bearer API Key。

## 输入与结果

- state 支持纯文本或 JSON 字符串、对象、数组。
- 每次 1–100 个问题，可混合 Choice、Score、Noul；问题 ID 必填且唯一。
- instructions 支持纯文本和 JSON 结构。Choice criteria 为最多 255 项的对象；Score 为 2–10 项有序描述数组；Noul criteria 可省略，或填写 true / false 描述。
- Score 保留从 0 开始的等级加权分值；Noul 显示“是”的概率。Choice / Score 的 confidence 独立显示，不解释成准确率。
- 显示请求快照、实际返回模型、完整响应耗时、服务端 Token usage、HTTP 状态和原始响应。缺失字段不补零，不估算费用。
- 响应缺少问题、类型不匹配、分值越界或概率分布异常时明确提示；保留原始响应供排查。

## 问题表单

主页面仅显示问题类型、摘要和标准数量。新增、编辑在模态框完成；保存时校验问题与 ID，取消或关闭不提交修改，点击遮罩不关闭。

默认用“是非判断 / 类别选择 / 等级评分”选择类型，问题 ID 自动生成，可在高级设置修改。

- Choice：逐项填写名称与可选说明，支持添加、移除。无说明时发送 null，重复名称在提交或转换 JSON 时拦截。
- Score：填写 2–10 个等级说明，支持上移、下移；当前顺序决定从 0 开始的等级编号。
- Noul：直接写是非问题；“什么情况算是 / 否”可分别补充，两者留空时不发送 criteria。
- 每种类型的判定标准单独保留，切换类型后可恢复。高级 JSON 与简单表单可互转；结构化描述、无效 JSON 或类型不匹配时保留 JSON，避免丢失原内容。
- instructions 默认纯文本，结构化输入在高级设置启用。

## 保存与边界

草稿、密钥和最近 20 次运行只保留在窗口内存。切换页面后可继续查看，关闭窗口后清除。记录不包含 API Key；后端对服务端回显的相同密钥文本脱敏。加载记录回填编辑区后，重新运行才会生成新结果。

超时 1–300 秒；请求和响应各不超过 2 MiB。运行时禁止重复提交，但可以切换页面。浏览器仅支持查看界面，真实请求需要 Windows 桌面运行时。此版本是交互式单状态、多问题试验台，不包含数据集批跑或统计准确率评测。

协议核对来源（2026-09-24）：[API reference](https://docs.typesafe.ai/api)、[Score](https://docs.typesafe.ai/primitives/score)、[Choice](https://docs.typesafe.ai/primitives/choice)、[Noul](https://docs.typesafe.ai/primitives/noul)。兼容服务的实际连通性与行为需要使用该服务的配置验证。
