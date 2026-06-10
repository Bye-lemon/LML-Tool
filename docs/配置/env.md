# 用户级环境变量配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[env.*]`** 段（原独立文件 `env.toml` 已合并，见 [config.md](config.md)）

## 设计原则

- **仅管理可通过用户环境变量配置的项**（Windows：`HKCU\Environment`）。
- **一级：类别**（npm / pip / uv / rustup / openai）。
- **二级：profile**，应用 profile 时写入/清除对应 env。

## 示例

```toml
[env.npm]
active = "npmmirror"

[env.npm.profiles.npmmirror]
name = "npmmirror"
registry = "https://registry.npmmirror.com"

[env.openai]
active = "official"

[env.openai.profiles.official]
name = "OpenAI 官方"
base_url = "https://api.openai.com/v1"
api_key = ""
```

## 各类别 env 映射

| 类别 | Profile 字段 | 环境变量 |
|------|-------------|----------|
| npm | registry | NPM_CONFIG_REGISTRY |
| pip | index_url, trusted_host | PIP_INDEX_URL, PIP_TRUSTED_HOST |
| uv | index_url | UV_DEFAULT_INDEX, UV_INDEX_URL |
| rustup | dist_server, update_root | RUSTUP_DIST_SERVER, RUSTUP_UPDATE_ROOT |
| openai | api_key, base_url, org_id | OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_API_BASE, OPENAI_ORG_ID |

字段留空表示应用时**清除**对应 env。

## CLI

```bash
lml-tool env profiles
lml-tool env state [--manager npm|pip|uv|rustup|openai]
lml-tool env apply --manager rustup --profile rsproxy
```
