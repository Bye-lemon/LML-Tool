# 本地代理配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[proxy.*]`** 段（原独立文件 `proxy.toml` 已合并，见 [config.md](config.md)）。

## 功能说明

- **仅支持 Windows**。读写系统「代理服务器」设置（`HKCU\...\Internet Settings`），与系统设置中的代理一致。
- 支持多个代理 **profile**，在「网络」页的「本地代理」Tab 中可选择「应用」某一配置或「关闭代理」。
- 每个 profile 可配置：代理地址与端口、排除列表、本地(Intranet)地址是否不走代理。

## 配置结构

- **default_profile**（可选）：默认选中的 profile ID。
- **profiles**：若干 `[proxy.profiles.剖面ID]`，剖面ID 为英文/数字标识（如 `clash`、`work`）。

### 配置剖面（profiles）

```toml
[proxy]
default_profile = "clash"

[proxy.profiles.clash]
name = "Clash 本地"
server = "127.0.0.1:7890"
bypass = "localhost;127.*;10.*;192.168.*;*.local"
bypass_local = true
```

- **name**：在界面中显示的剖面名称。
- **server**：代理地址，格式为 `host:port`（如 `127.0.0.1:7890` 或 `proxy.company.com:8080`）。
- **bypass**：不使用代理的地址列表，多个条目用**英文分号(;)** 分隔。支持通配符（如 `127.*`、`*.local`）。
- **bypass_local**：为 `true` 时，本地(Intranet)地址不走代理（对应系统选项「请勿将代理服务器用于本地(Intranet)地址」），会写入 `ProxyOverride` 中的 `<local>`。

## 与系统设置对应关系

| 配置项   | 系统/注册表         |
|----------|----------------------|
| server   | 代理 IP 地址 + 端口  |
| bypass   | 代理排除列表（; 分隔）|
| bypass_local | 请勿将代理用于本地地址 |

应用或关闭代理后，系统设置中的「使用代理服务器」及上述项会同步更新。
