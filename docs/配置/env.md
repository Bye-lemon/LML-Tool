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
| `secret_vars` | 存入凭据管理器的变量名。未指定时按 `*_KEY` / `*TOKEN*` 等命名规则推断；显式 `[]` 表示全部按普通值保存 |
| `active` | 上次应用的 Profile ID（可选） |
| `profiles.<id>` | Profile 表；除 `name` 外，键名与 `vars` 中的变量名一致 |

自定义项目的 Profile 字段名**即环境变量名**。标记为 `secret_vars` 的字段不会以明文写入 `config.toml`。

在编辑器中清空凭据字段并保存，会删除该字段在凭据管理器中的值；重新打开仍为空。保存配置不会立即修改 Windows 环境变量，需另行应用 Profile。直接编辑配置片段时，省略某个凭据字段表示保留已有凭据，显式空字符串表示清除。

在项目 Editor 中修改项目 ID 或变量名，会随保存迁移所有 Profile 的取值，并保留 Profile 名称及 `active` 记录。Editor 切换到 Raw 时可能出现临时的 `__source_id`、`__var_renames` 字段，它们用于标识改名前的对象，保存后会被消费，不写入最终 `config.toml`。在 Raw 中直接改表名或变量名时，应同步迁移取值，或使用这两个字段声明来源；仅删除旧定义再添加新定义不能表达改名。

项目内的变量名不可为空或按大小写重复，Profile ID 不可为空或重复。变量名在 Editor 中统一为大写，读取已有小写键时保留其值；存在大小写冲突时会提示在 Raw 中修正。可删除最后一个项目并保存空集合。

## CLI

```bash
lml-tool env profiles
lml-tool env state [--manager <项目ID>]
lml-tool env apply --manager <项目ID> --profile <profileId>
```

`--manager` 支持内置 ID 与自定义项目 ID（如 `anthropic`）。
