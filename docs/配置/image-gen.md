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
