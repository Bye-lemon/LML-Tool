# GPT-Image 生图（config.toml · image_gen 段）

配置路径：**`~/.lml-tool/config.toml`** 中的 `[image_gen.*]`（虚拟文件 `image-gen.toml`）。

工具页 **GPT-Image 生图** 从此段读取多个 OpenAI 兼容服务（base_url、model），API Key 由 Windows 凭据管理器托管，不会写入 TOML 明文。

## TOML 结构

```toml
[image_gen]
active = "openai"

[image_gen.services.openai]
label = "OpenAI 官方"
base_url = "https://api.openai.com/v1"
api_key = ""
model = "gpt-image-2"

[image_gen.services.custom]
label = "自定义网关"
base_url = "https://gateway.example.com/v1"
api_key = ""
model = "gpt-image-2"
```

| 字段 | 说明 |
|------|------|
| `active` | 工具页默认选中的服务 ID |
| `services.{id}.label` | 下拉框显示名 |
| `services.{id}.base_url` | OpenAI 兼容根 URL，可带 `#` 注释后缀 |
| `services.{id}.api_key` | 留空；保存时写入凭据库 `image_gen/services/{id}/api_key` |
| `services.{id}.model` | 默认 `gpt-image-2` |

## API 兼容性

Rust 后端调用：

- 文生图：`POST {base_url}/images/generations`
- 编辑：`POST {base_url}/images/edits`（multipart，最多 16 张原图 + 可选 PNG mask）

请求体使用 `response_format: b64_json`；**不传** `input_fidelity`（gpt-image-2 会报错）。

### 宽高比 → size

| UI | size |
|----|------|
| 1:1 | `1024x1024` |
| 16:9 | `1536x864` |
| 9:16 | `864x1536` |
| 4:3 | `1472x1104` |
| 3:4 | `1104x1472` |
| 自动 | 不传 `size` |

## 设置与示例

- 设置 → 配置 → **GPT-Image**：表单增删服务
- 示例片段：`image-gen-minimal`（见 [`samples/image_gen.toml`](../../src-tauri/src/samples/image_gen.toml)）

## 相关文件

| 层 | 路径 |
|----|------|
| Rust 实现 | `src-tauri/src/image_gen.rs` |
| Tauri 命令 | `src-tauri/src/commands/image_gen.rs` |
| 工具页 | `src/pages/ImageGenPage.tsx` |
| 配置表单 | `src/pages/settings/config-forms/ImageGenConfigForm.tsx` |

## 任务队列与本机历史

工具页提交的生成和修改任务统一进入 Rust 持久队列，串行执行（并发为 1），最多保留 20 个未完成任务。参数在提交时固定；原图、参考图和蒙版复制到任务目录，排队期间修改原文件不会改变已提交任务。服务按照任务的 service_id 精确选择，执行时读取该服务当前配置；删除服务会导致该任务失败，不会回退到 active 服务。

历史位置为 `%USERPROFILE%\.lml-tool\image-gen-history\`：每个任务包含参数、状态、提交/开始/结束时间、错误说明和图片结果路径。输入图片和结果均保存在该任务子目录。服务 API Key 不进入任务清单，服务端原始错误正文不写入历史。提示词及本地输入图片本身属于历史内容。

- 排队任务可取消，已经提交的任务不提供假定能停止云端请求的取消按钮。
- 失败或中断任务只能显式重试；界面会提示重复生成/计费的可能，重试记录关联原任务。相同提交 ID 幂等，在途重复重试被拒绝。
- 应用重启后，未完成任务标为“会话中断”，不会自动重新提交。网络超时或退出应用不能证明云端请求未执行，应先核实服务端结果。
- 历史可复用参数、查看结果。编辑任务保存后的蒙版也可复用。
- 本机历史上限为 1000 条、2 GB；接近磁盘上限时拒绝新任务，不自动删除记录。历史参数总量最大 8 MB，单个历史清单最大 2 MB、单张输入/结果最大 64 MB、一次结果读取最大 128 MB。达到限制后，可备份并清理历史目录，再重启应用。

实现验证只使用 Mock 和专用临时目录，不调用真实生图服务或用户凭据。
