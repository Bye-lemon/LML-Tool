# 用户级环境变量配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[env.*]`** 段（原独立文件 `env.toml` 已合并，见 [config.md](config.md)）。

## 设计原则

- **仅管理可通过用户环境变量配置的项**（Windows：`HKCU\Environment`）。
- **一级：项目** — 在配置中声明 `vars` 列表（含 npm / pip 等，均可增删）。
- **二级：Profile** — 应用 Profile 时写入/清除对应 env；字段留空表示**清除**该变量。

## 内置项目示例

内置项目（npm / pip / uv / rustup / openai）与自定义项目使用**相同结构**：`vars` 列表 + Profile 键名即环境变量名。

```toml
[env.npm]
label = "NPM"
vars = ["NPM_CONFIG_REGISTRY"]
active = "npmmirror"

[env.npm.profiles.npmmirror]
name = "npmmirror"
NPM_CONFIG_REGISTRY = "https://registry.npmmirror.com"

[env.openai]
label = "OpenAI"
vars = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_API_BASE", "OPENAI_ORG_ID"]
secret_vars = ["OPENAI_API_KEY"]
active = "official"

[env.openai.profiles.official]
name = "OpenAI 官方"
OPENAI_BASE_URL = "https://api.openai.com/v1"
OPENAI_API_BASE = "https://api.openai.com/v1"
OPENAI_API_KEY = ""
OPENAI_ORG_ID = ""
```

## 自定义项目

在 **设置 → 配置文件管理 → 环境变量项目**（Editor）中创建项目并指定变量；在 **环境变量** 页维护各 Profile 取值。

```toml
[env.anthropic]
label = "Anthropic"
vars = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]
secret_vars = ["ANTHROPIC_API_KEY"]
active = "work"

[env.anthropic.profiles.work]
name = "Work"
ANTHROPIC_API_KEY = ""
ANTHROPIC_BASE_URL = "https://api.anthropic.com"
```

| 字段 | 说明 |
|------|------|
| `label` | 显示名称（可选，默认同项目 ID） |
| `vars` | 此项目管理的 Windows 环境变量名列表（必填） |
| `secret_vars` | 存入凭据管理器的变量名（可选；未指定时按 `*_KEY` / `*TOKEN*` 等命名规则推断） |
| `active` | 上次应用的 Profile ID（可选） |
| `profiles.<id>` | Profile 表；除 `name` 外，键名与 `vars` 中的变量名一致 |

自定义项目的 Profile 字段名**即环境变量名**。标记为 `secret_vars` 的字段不会以明文写入 `config.toml`。

## CLI

```bash
lml-tool env profiles
lml-tool env state [--manager <项目ID>]
lml-tool env apply --manager <项目ID> --profile <profileId>
```

`--manager` 支持内置 ID 与自定义项目 ID（如 `anthropic`）。
