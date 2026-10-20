# 决策模型试验台

入口：开发 → 决策模型试验台，路由 `/tools/decision-lab`。

按 TypeSafe 官方 HTTP 契约发送 `model`、`state`、`questions`，通过 Rust 后端执行一次 POST，不自动重试、不跟随重定向。默认完整地址为 `https://api.typesafe.ai/v1/systemone`，可改为提供相同请求与响应结构的兼容 API 完整地址。不会追加路径或转换 Chat Completions 协议。模型 ID 以服务商实际提供的名称为准，认证采用可选 Bearer API Key。

## 输入与结果

- state 默认按上下文字段填写，支持添加、移除“字段名＋字段值”，发送时组成 JSON 对象。字段名必填且去除首尾空格后不能重复；文本值保留原文，JSON 值支持数字、布尔值、null、对象或数组，无效 JSON 会阻止发送。
- 仍支持纯文本或 JSON 字符串、对象、数组输入。字段可转换为 JSON，JSON 对象可无损转换回字段；纯文本转为名为 `text` 的字段。JSON 字符串、数组或无效内容无法直接转为字段时保留原输入。
- 每次 1–100 个问题，可混合 Choice、Score、Noul、Box；问题 ID 必填且唯一。
- instructions 支持纯文本和 JSON 结构。Choice criteria 为最多 255 项的对象；Score 为 2–10 项有序描述数组；Noul criteria 可省略，或填写 true / false 描述。
- Score 保留从 0 开始的等级加权分值；Noul 显示“是”的概率。Choice / Score 的 confidence 独立显示，不解释成准确率。
- 显示请求快照、实际返回模型、完整响应耗时、服务端 Token usage、HTTP 状态和原始响应。缺失字段不补零，不估算费用。
- 响应缺少问题、类型不匹配、分值越界或概率分布异常时明确提示；保留原始响应供排查。

## 问题表单

左侧的上下文作为独立区域放在问题列表上方，由所有问题共用；问题卡片内填写问题与判定标准，接口配置按需展开。右侧展示决策、概率和输入 / 输出 JSON。左右宽度可调整，宽屏时两侧独立滚动；窄窗口或低高度窗口恢复页面滚动，运行按钮保持可达。

问题在页面内直接编辑，支持添加、移除，发送前统一校验。输入修改后明确标注右侧仍为所选记录的运行结果。

默认用“是非判断 / 类别选择 / 等级评分 / 目标定位”选择类型，问题 ID 自动生成，可在高级设置修改。

- Choice：每项采用字段卡片布局，上方填写名称，下方填写整行可选说明，支持添加、移除。无说明时发送 null，重复名称在提交或转换 JSON 时拦截。
- Score：采用同样的卡片间距与整行说明框，填写 2–10 个等级说明，支持上移、下移；当前顺序决定从 0 开始的等级编号。
- Noul：直接写是非问题；“什么情况算是 / 否”可分别补充，两者留空时不发送 criteria。
- 每种类型的判定标准单独保留，切换类型后可恢复。高级 JSON 与简单表单可互转；结构化描述、无效 JSON 或类型不匹配时保留 JSON，避免丢失原内容。
- instructions 默认纯文本，结构化输入在高级设置启用。

## 保存与边界

草稿、密钥和最近 20 次运行只保留在窗口内存。切换页面后可继续查看，关闭窗口后清除。记录不包含 API Key；后端对服务端回显的相同密钥文本脱敏。加载记录回填编辑区后，重新运行才会生成新结果。

超时 1–300 秒；System One 请求最多 32 MiB，Decision API 请求与所有响应最多 2 MiB。运行时禁止重复提交，但可以切换页面。浏览器仅支持查看界面，真实请求需要 Windows 桌面运行时。此版本是交互式单状态、多问题试验台，不包含数据集批跑或统计准确率评测。

协议核对来源（2026-09-24）：[API reference](https://docs.typesafe.ai/api)、[Score](https://docs.typesafe.ai/primitives/score)、[Choice](https://docs.typesafe.ai/primitives/choice)、[Noul](https://docs.typesafe.ai/primitives/noul)。兼容服务的实际连通性与行为需要使用该服务的配置验证。


## Jev 1.14 图片与定位（2026-10-20）

- System One 默认固定 `jev-1.14.0`；模型 ID 仍可编辑。图片和 Box 为官方实验能力，图片请求自动发送 `TypeSafe-Danger-Zone-Images: true`。
- 使用统一文件导入入口选择 PNG、JPEG。前端和后端检查每边 280–1568 像素、单张最多 16 MiB；拒绝动画 PNG。不会自动缩放、裁剪或转换格式。服务端还会校验图片展开后的总大小与上下文限制。
- 图片按唯一引用写入顶层 `assets`，图片引用与原上下文共同写入 `state` 的 `images`、`context` 字段。界面显示引用，可复制到问题指令、Choice / Score / Noul 的判定说明或高级 JSON；文本原有字段位于 `context` 下。
- Box 只发送 `type` 与 `instructions`，不发送 criteria。结果验证 0–1 坐标、边界顺序及 confidence，并在本次运行的图片快照上叠加框。多图时手动选择指令对应的图片；接口未返回图片 ID，不推断归属。
- Box 没有“未找到”返回值。目标不存在时也会返回框，应另加 Noul 判断是否存在；定位框与 confidence 均不代表实测准确率。
- 接口配置可启用长上下文：发送 `TypeSafe-Danger-Zone-Long-Context: true`，官方上限为每请求、每问题 262k Token，可能更慢且准确率下降。默认关闭。
- 图片和运行记录仅保留在窗口会话内存；运行时发送到填写的接口。现有 Decision API 的图片格式和 2 MiB 请求限制保持原约定。

协议来源：[Images](https://docs.typesafe.ai/images)、[Box](https://docs.typesafe.ai/primitives/box)、[Models](https://docs.typesafe.ai/models)。本地回归使用模拟响应与本地 HTTP 服务，不代表真实服务准确率或账户权限验收。
