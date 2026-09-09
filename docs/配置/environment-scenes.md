# 环境场景

在“环境变量 → 环境场景”编辑，保存于统一 `config.toml` 的 `[environment_scenes]` 节。它是环境页的子功能，不增加独立侧栏或重复设置表单。

`scenes` 为数组，最多 64 项：

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `id` | string | 字母、数字、短横线，最长 80 字节；界面自动生成 |
| `name` | string | 1–80 个字符 |
| `environment` | array | 最多 32 个不同项目，每项含 `manager`、`profile_id`；运行时从环境配置解析变量，重复变量拒绝 |
| `proxy` | optional table | `enabled`、`server_profile_id`、`bypass_profile_ids`、`bypass_local`；省略代表不修改 |
| `network` | optional table | `profile_id`、`interface`；省略代表不修改 |

至少选择一项变更。引用的 Profile 必须存在；网络接口必须明确选择。场景不复制环境值或凭据，不更改单项 Profile 的默认选择。

应用采用先预览后确认，120 秒一次性令牌；预览捕获的配置或实际状态变化时需重做。更改网络可能中断远程连接，失败后的逐步恢复结果直接显示。删除场景只删除定义，不改变系统状态。详见 [扩展实施记录](../system-tools-expansion.md)。
