# 本地代理配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[proxy.*]`** 段。

## 功能说明

- **仅支持 Windows**。读写系统「代理服务器」设置。
- 配置分为两类独立的 **Profile**：
  - **代理 Profile**（`server_profiles`）：仅定义 `host:port`
  - **排除 Profile**（`bypass_profiles`）：定义不走代理的地址规则
- 应用时在界面分别选择代理 Profile、**多个**排除 Profile，以及是否启用 `bypass_local`。

## 配置结构

```toml
[proxy]
default_server_profile = "clash"
default_bypass_profiles = ["local", "company"]
bypass_local = true

[proxy.server_profiles.clash]
name = "Clash 本地"
server = "127.0.0.1:7890"

[proxy.bypass_profiles.local]
name = "本地网络"
bypass_local = true

[[proxy.bypass_profiles.local.entries]]
pattern = "localhost"
comment = "本机"

[[proxy.bypass_profiles.local.entries]]
pattern = "127.*"
comment = "环回地址"
```

### 代理 Profile（server_profiles）

- **name**：显示名称
- **server**：`host:port`

### 排除 Profile（bypass_profiles）

- **name**：显示名称
- **entries**：规则列表；**pattern** 支持通配符；**comment** 可选

### 应用偏好（[proxy] 段）

- **default_server_profile**：默认选中的代理 Profile
- **default_bypass_profiles**：默认启用的排除 Profile ID 列表（可多个）
- **bypass_local**：本地(Intranet)地址不走代理（独立于排除 Profile，在代理页管理）

### 旧格式兼容

仍支持旧版 `[proxy.profiles.*]`（内嵌 server + bypass 字符串）及 `servers` / `bypass_groups` 键名；加载时自动识别。

## 与系统设置对应关系

| 配置 | 系统 |
|------|------|
| server_profiles.server | 代理地址 |
| bypass_profiles | 排除列表 |
| bypass_local | 本地地址不走代理 |
