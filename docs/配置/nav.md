# 网页导航配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[[nav.groups]]`** 段（原独立文件 `nav.toml` 已合并，见 [config.md](config.md)）。

## 功能说明

- 按**分组（groups）**组织链接，桌面端「导航」页展示分组与链接，点击后在默认浏览器中打开对应 URL。
- 若 `[[nav.groups]]` 段不存在或为空，应用会使用内置默认链接（如 Google、GitHub、维基等）；配置后即使用自定义内容。

## 配置结构

在 `config.toml` 中使用 **`[[nav.groups]]`** 表数组；设置页「网页导航」编辑器保存时写入该段（界面片段为 `[[groups]]`，合并后变为 `[[nav.groups]]`）。

### 分组与链接

```toml
[[nav.groups]]
name = "开发"
[[nav.groups.links]]
label = "GitHub"
url = "https://github.com"
[[nav.groups.links]]
label = "Stack Overflow"
url = "https://stackoverflow.com"

[[nav.groups]]
name = "文档"
[[nav.groups.links]]
label = "Python"
url = "https://docs.python.org"
[[nav.groups.links]]
label = "Tauri"
url = "https://v2.tauri.app"
```

- **groups**：数组，每个元素为一个分组。
- **groups[].name**：该分组在界面中的显示名称（如「开发」「文档」）。
- **groups[].links**：该分组下的链接数组。
- **groups[].links[].label**：链接显示名。
- **groups[].links[].url**：链接地址（必填，建议使用完整 https 地址）。

### 完整示例

```toml
[[groups]]
name = "常用"
[[groups.links]]
label = "Google"
url = "https://www.google.com"
[[groups.links]]
label = "内网"
url = "http://192.168.1.1"

[[groups]]
name = "开发"
[[groups.links]]
label = "GitHub"
url = "https://github.com"
[[groups.links]]
label = "Stack Overflow"
url = "https://stackoverflow.com"
```

## 说明

- 分组顺序与配置中的书写顺序一致。
- 链接顺序同理。
