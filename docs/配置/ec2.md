# EC2 配置规范

配置位于 **`~/.lml-tool/config.toml`** 的 **`[tenants.*]`** 段（原独立文件 `ec2.toml` 已合并，见 [config.md](config.md)）。

## 功能说明

- **开机**：启动已停止的实例（StartInstances）。
- **关机**：正常停止实例（StopInstances，可配置 force=false）。
- **强制关机**：强制停止实例（StopInstances，force=true）。
- **状态查询**：查询实例当前状态（running/stopped/pending/stopping 等）。

## 配置结构

按**租户（tenant）**组织：每个租户对应一套 AWS 凭证与一批机器；机器列表中的 `id` 为 EC2 实例 ID，`alias` 为在界面中的显示名。

### 租户与 AWS 凭证

```toml
[tenants.租户名.aws]
alias = "显示名"           # 在界面中显示的租户名称
region = "us-east-1"      # AWS 区域
access_key_id = "AKIA..."
secret_access_key = "..."
# 仅在使用 STS 临时凭证时需要
# session_token = "..."
```

- **租户名**：任意英文/数字标识（如 `work`、`personal`），用于区分多套账号。
- **alias**：该租户在界面上的显示名称。
- **session_token**：仅在使用 STS 临时凭证时填写；长期 AK/SK 可省略。

### 机器列表

同一租户下的机器在 `[tenants.租户名.machines]` 中配置。键为**简短标识**（便于配置与脚本引用），值为包含 `id` 与 `alias` 的表格：

```toml
[tenants.租户名.machines]
web1 = { id = "i-0123456789abcdef0", alias = "Web 服务器 1" }
job2 = { id = "i-0fedcba9876543210", alias = "Job 节点 2" }
```

- **id**：EC2 实例 ID（必填）。
- **alias**：在界面中显示的机器名称（必填）。

### 完整示例

```toml
[tenants.work.aws]
alias = "公司账号"
region = "ap-northeast-1"
access_key_id = "AKIA..."
secret_access_key = "..."

[tenants.work.machines]
web = { id = "i-0123456789abcdef0", alias = "生产 Web" }
job = { id = "i-0fedcba9876543210", alias = "批处理" }

[tenants.personal.aws]
alias = "个人账号"
region = "us-east-1"
access_key_id = "AKIA..."
secret_access_key = "..."

[tenants.personal.machines]
dev = { id = "i-00000000000000001", alias = "开发机" }
```

## 安全说明

- 配置文件含敏感信息，请勿提交到版本控制。
- 建议将 `~/.lml-tool` 目录权限设为仅当前用户可读（如 `chmod 700 ~/.lml-tool`）。
