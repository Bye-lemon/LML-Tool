# 本地代理配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[proxy.*]`** 段。

## 功能说明

- **仅支持 Windows**。通过 Windows 原生 WinINet API 读写当前用户的 LAN 手动代理及设置脚本，应用时保留自动检测设置。
- 配置分为两类独立的 **Profile**：
  - **代理 Profile**（`server_profiles`）：仅定义 `host:port`
  - **排除 Profile**（`bypass_profiles`）：定义不走代理的地址规则
- 手动代理与设置脚本分别启用，统一点击“应用”后生效。手动代理选择代理 Profile，可组合多个排除 Profile 和 `bypass_local`；排除规则允许为空。
- 设置脚本填写完整 HTTP/HTTPS 地址，不要求 `.pac` 扩展名，不支持 URL 内嵌账号密码。脚本负责按访问目标选择代理，手动排除规则不覆盖脚本规则。
- 关闭任一方式保留其地址；手动代理关闭时保留系统的手动代理地址及排除规则。
- 本地代理页管理系统配置，不会使 NLP 下载器获得执行 PAC 的能力。
- 本地代理页将当前状态和待编辑配置分别展示，应用按钮保持可见；完整的系统实际值与待应用值对照可展开查看。工作台模式也能独立保留、关闭或启用指定 PAC，见 [工作模式说明](../workbench-home.md)。

## 配置结构

```toml
[proxy]
use_setup_script = false
setup_script_url = ""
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

- **use_setup_script**：上次成功应用的脚本开关选择。
- **setup_script_url**：保存的脚本地址，关闭脚本时保留。
- **default_server_profile**：默认选中的代理 Profile
- **default_bypass_profiles**：默认启用的排除 Profile ID 列表（可多个）
- **bypass_local**：本地(Intranet)地址不走代理（独立于排除 Profile，在代理页管理）

页面中的手动代理开关、脚本开关及脚本地址以系统实际状态初始化，不用应用偏好代替系统状态。旧配置缺少脚本字段时不会补写关闭值；编辑代理 Profile 时保留已有脚本字段。

应用先校验输入，再读取原状态、写入目标配置、通知 Windows 并回读核对。写入、通知或回读失败时尝试恢复原状态，报告恢复结果。系统配置已应用而偏好保存失败时，分别报告两种结果。成功应用仅代表配置写入并回读一致，不代表脚本可下载或请求可连通。

CLI/MCP 的既有应用与关闭命令只改变手动代理，保留设置脚本及自动检测设置。状态查询增加脚本开关、脚本地址和自动检测状态。两个代理开关关闭时，仍可能存在自动检测配置，页面不宣称保证直连。

### 旧格式兼容

仍支持旧版 `[proxy.profiles.*]`（内嵌 server + bypass 字符串）及 `servers` / `bypass_groups` 键名；加载时自动识别。

## 与系统设置对应关系

| 配置                   | 系统             |
| ---------------------- | ---------------- |
| server_profiles.server | 代理地址         |
| bypass_profiles        | 排除列表         |
| bypass_local           | 本地地址不走代理 |
| use_setup_script       | 使用设置脚本     |
| setup_script_url       | 脚本地址         |
