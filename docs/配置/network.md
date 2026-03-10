# 网络配置规范

配置文件路径：**`~/.lml-tool/network.toml`**（Windows 为 `%USERPROFILE%\.lml-tool\network.toml`）。

## 功能说明

- 支持**固定 IP（static）**与 **DHCP（自动获取 IP）** 两种模式。
- 支持**固定 DNS**（列表）与 **自动获取 DNS（auto）**。
- 桌面端「网络」页展示配置的 profile 列表与当前默认网卡，可选择并「应用」某 profile（Windows 使用 netsh，Linux 使用 nmcli 等）。

## 配置结构

### 全局默认

```toml
[network]
default_interface = "Ethernet"
```

- **default_interface**：默认使用的网卡/连接名称（如 Windows 的 `"Ethernet"`、`"WLAN"`，Linux 的 `"eth0"`、`"wlan0"`）。应用 profile 时若不指定网卡则使用此项。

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
[network]
default_interface = "Ethernet"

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

- 应用某 profile 时，程序会根据当前操作系统调用对应接口（如 Windows netsh、Linux nmcli）写入 IP/DNS；若当前环境未实现或权限不足，需在对应平台实现或使用管理员权限。
