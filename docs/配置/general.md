# 通用配置（[general] 段）

配置位于 **`~/.lml-tool/config.toml`** 的 **`[general]`** 段（原独立文件 `general.toml` 已合并，见 [config.md](config.md)）。

由应用内 **设置 → 通用** 与 **设置 → AI 与集成 → MCP 服务** 等界面写入，也可手动编辑（修改后部分项需重启或按界面提示操作）。

## 关闭行为与自启动

- `close_behavior`：`"to_tray"`（收起到托盘）或 `"exit"`（直接退出）
- `autostart_enabled`：是否开机自启动
- `start_minimized`：启动时是否最小化

## MCP 服务

见界面「MCP 服务」：端口、启用状态、工具列表、鉴权 Token 等字段。

Token 保存在 Windows 凭据管理器。`mcp_auth_required` 由保存逻辑维护，表示服务是否必须鉴权；启用鉴权但无法读取 Token 时不会启动无鉴权服务。关闭鉴权会删除对应凭据。旧版磁盘中的空 `mcp_auth_token` 字段仍按引用已有凭据处理。

服务仅绑定本机地址并校验 HTTP Host/Origin。不带 Origin 的本地客户端可以使用 `Authorization: Bearer <token>`；浏览器请求必须来自显式允许的本机 Origin。

## 在线导航镜像

用于「工具 → 网页导航 → 在线导航镜像」从远程 YAML 同步卡片数据。

- **`webstack_mirror_url`**（字符串）：webstack 风格 YAML 的 **直链**（例如 `raw.githubusercontent.com/.../webstack.yml`）。请勿使用 GitHub 的 `blob` 网页地址，否则拉取到的是 HTML 无法解析。
- **`webstack_sync_interval_minutes`**（无符号整数）：自动同步间隔（分钟）。**`0`** 表示不在后台定时拉取，仅可在导航页点击「立即同步」。

同步成功后的解析结果缓存在**系统缓存目录**下的 **`lml-tool/webstack_mirror_cache.json`**（例如 Linux `~/.cache/lml-tool/`，macOS `~/Library/Caches/lml-tool/`，Windows 为 `%LOCALAPPDATA%` 下对应路径），断网时仍可显示上次成功的数据；失败时会尽量保留旧缓存并在界面提示错误信息。

各站点 Logo 会按需下载到同一缓存根目录下的 **`webstack-logos/`**（按 URL 哈希命名），下次进入「在线导航镜像」时优先读本地文件。
