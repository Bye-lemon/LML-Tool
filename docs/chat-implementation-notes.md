# 桌面 Chat 实施说明

## 1) 能力差距与实现映射

| Cherry 对标能力 | 当前实现 | 备注 |
| --- | --- | --- |
| 助手与话题 | 已实现 | `assistant/topic` 的创建、切换、删除与持久化 |
| 多轮消息 | 已实现 | 话题消息持久化、上下文窗口裁剪 |
| 模型调用 | 已实现 | 复用后端 `llm::chat_completion` |
| Token 估算 | 已实现 | 前端本地估算 + 后端估算命令 |
| 联网搜索 | 已实现（MVP） | 通过 Wikipedia OpenSearch 拉取摘要 |
| 知识库 | 已实现（MVP） | 文本导入、分块、关键词检索注入上下文 |
| MCP 工具 | 已实现（MVP） | Chat 内可列工具与调用工具 |
| 清除上下文 | 已实现 | 保留最近 N 条消息 |
| 上传图片/文档 | 部分实现 | 首版先支持文本导入知识库，文件解析后续补齐 |
| 流式输出 | 未实现 | 当前为非流 `chat_send`，后续补 `stream` |

## 2) 领域模型

- `Assistant`：助手级 Prompt 与默认模型参数。
- `Topic`：每个助手下的独立话题（会话）。
- `Message`：多轮消息，支持 `parent_id` 与 token 预估。
- `ToolCall`：工具调用审计结构（为后续扩展保留）。

## 3) 存储策略

- 路径：`~/.lml-tool/`
  - `chat_store.json`（助手/话题/消息）
  - `chat_settings.toml`（界面偏好）
  - `chat_kb.json`（知识库分块）
- 说明：当前为 JSON/TOML 落地，兼容简单部署；后续可平滑迁移 SQLite。

## 4) 对外命令面（Tauri）

- 会话域：
  - `chat_list_assistants`, `chat_create_assistant`, `chat_update_assistant`, `chat_delete_assistant`
  - `chat_list_topics`, `chat_create_topic`, `chat_rename_topic`, `chat_delete_topic`
  - `chat_get_topic_messages`, `chat_clear_topic_messages`
- 对话域：
  - `chat_send`, `chat_estimate_tokens`
- 工具域：
  - `chat_web_search`, `chat_kb_add_document`, `chat_kb_search`
  - `chat_mcp_list_tools`, `chat_mcp_call_tool`
- 设置与指标：
  - `chat_get_settings`, `chat_save_settings`, `chat_metrics`

## 5) 工具编排策略（首版）

- `chat_send` 在发送时可按开关追加三类上下文：
  - 联网搜索摘要
  - 知识库检索片段
  - MCP 调用结果（`/tool <name> <json>`）
- 将工具结果统一注入 `system` 上下文，降低主模型提示复杂度。

## 6) 性能与稳定性基线

- 上下文窗口默认 20 条，可按助手配置。
- 存储写入串行化，避免并发写文件冲突。
- UI 采用按需刷新（切助手、切话题、发送后刷新）。
- 统一错误回传字符串，在状态栏可视化显示。

## 7) 后续优先项

1. 流式输出与中断（`chat_send_stream`）。
2. 文件上传解析管线（PDF/图片/OCR）。
3. SQLite 迁移（带历史数据迁移脚本）。
4. 工具调用可视化时间线与失败重试。
