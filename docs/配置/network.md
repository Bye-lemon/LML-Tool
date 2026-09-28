# 网络配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[network.*]`** 段（原独立文件 `network.toml` 已合并，见 [config.md](config.md)）。

## 功能说明

- 支持**固定 IP（static）**与 **DHCP（自动获取 IP）** 两种模式。
- 支持**固定 DNS**（列表）与 **自动获取 DNS（auto）**。
- 桌面端「网络」页展示配置的 profile 列表，需先选择网卡再点击「应用」某 profile（Windows 通过 Rust 直接调用 COM/WMI 与 IP Helper API）。

## 配置结构

配置中仅包含 **配置剖面（profiles）**，无默认网卡项；应用时在界面选择网卡。

### 配置剖面（profiles）

每个 profile 在 `[network.profiles.剖面ID]` 下配置，**剖面ID** 为英文/数字标识（如 `dhcp`、`lab`、`yecai`）。

#### 仅自动获取 IP（DHCP）

```toml
[network.profiles.dhcp]
name = "自动获取 IP（办公网）"
mode = "dhcp"
dns = "auto"
```

- **name**：在界面中显示的剖面名称。
- **mode**：`"dhcp"` 表示自动获取 IP、掩码、网关。
- **dns**：`"auto"` 表示 DNS 随系统/接口自动获取。

#### 固定 IP + 固定 DNS

```toml
[network.profiles.lab]
name = "实验室固定 IP"
mode = "static"
ip = "192.168.10.100"
mask = "255.255.255.0"
gateway = "192.168.10.1"
dns = ["8.8.8.8", "114.114.114.114"]
```

- **mode**：`"static"` 表示使用下面指定的 ip、mask、gateway。
- **ip / mask / gateway**：必填。
- **dns**：字符串数组，按顺序使用的主 DNS、备 DNS。

#### 固定 IP + 自动 DNS

```toml
[network.profiles.yecai]
name = "夜彩网络"
mode = "static"
ip = "10.10.20.5"
mask = "255.255.255.0"
gateway = "10.10.20.1"
dns = "auto"
```

- **dns**：填 `"auto"` 表示不写死 DNS，由系统/接口自动获取。

### 完整示例

```toml
[network.profiles.dhcp]
name = "自动获取 IP（办公网）"
mode = "dhcp"
dns = "auto"

[network.profiles.lab]
name = "实验室固定 IP"
mode = "static"
ip = "192.168.10.100"
mask = "255.255.255.0"
gateway = "192.168.10.1"
dns = ["8.8.8.8", "114.114.114.114"]

[network.profiles.yecai]
name = "夜彩网络"
mode = "static"
ip = "10.10.20.5"
mask = "255.255.255.0"
gateway = "10.10.20.1"
dns = "auto"
```

## 说明

- 应用某 profile 时，Windows 使用 COM/WMI 与 IP Helper API 写入 IP/DNS，保留预览、确认、回滚与审计；权限不足时通过 Windows UAC 提权。官方仅支持 Windows。
