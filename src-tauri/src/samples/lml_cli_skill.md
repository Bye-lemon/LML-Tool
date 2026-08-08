---
name: lml-cli
description: 通过 lml-tool CLI 操作本机 EC2、网络、代理、镜像源与配置。在用户需要管理 EC2 实例、切换网络/代理 profile、或查询 lml-tool 配置时使用。
---

# lml-cli Skill

你可以通过 `lml-tool` CLI 操作本机工具能力（EC2/网络/代理/镜像源/配置），优先使用命令行而不是 MCP / GUI。

## 可用命令

- `lml-tool ec2 list-tenants [--json]`
- `lml-tool ec2 list-instances --tenant <tenant_id> [--json]`
- `lml-tool ec2 start --tenant <tenant_id> --instance <instance_id> [--json]`
- `lml-tool ec2 stop --tenant <tenant_id> --instance <instance_id> [--force] [--json]`
- `lml-tool ec2 reboot --tenant <tenant_id> --instance <instance_id> [--json]`
- `lml-tool network interfaces [--json]`
- `lml-tool network profiles [--json]`
- `lml-tool network apply --profile <profile_id> [--interface <name>] [--json]`
- `lml-tool proxy profiles [--json]`
- `lml-tool proxy apply --profile <profile_id> [--json]`
- `lml-tool proxy disable [--json]`
- `lml-tool proxy state [--json]`
- `lml-tool env profiles [--json]`
- `lml-tool env state [--manager npm|pip|uv|rustup|openai] [--json]`
- `lml-tool env apply --manager <id> --profile <profile_id> [--json]`
- `lml-tool toolchain node detect [--project-dir .] [--json]`
- `lml-tool toolchain node nvm list [--json]`
- `lml-tool toolchain node nvm use --version <ver> [--yes] [--json]`
- `lml-tool toolchain python detect [--project-dir .] [--json]`
- `lml-tool toolchain bun detect [--project-dir .] [--json]`
- `lml-tool toolchain git detect [--json]`
- `lml-tool toolchain node install --tool pnpm|corepack [--yes] [--json]`
- `lml-tool toolchain python install --tool uv [--yes] [--json]`
- `lml-tool mirrors scan [--project-dir .] [--json]`
- `lml-tool mirrors config-status [--json]`
- `lml-tool mirrors apply --ecosystem <eco> --preset <preset_id> [--scope env|file|both] [--json]`
- `lml-tool mirrors backups [--ecosystem npmrc|pip|uv|bunfig|maven|gradle|cargo] [--json]`
- `lml-tool mirrors restore --id <backup_id> [--json]`
- `lml-tool config path [--json]`
- `lml-tool config init [--json]`

## 使用规则

1. 先用 `--help` 或只读命令确认参数，再执行有副作用命令（start/stop/reboot/apply/disable）。
2. 对任何危险操作（如开关机、重启、网络切换、代理切换）在执行前必须 `Ask Human` 获取明确授权。
3. 自动化流程中默认追加 `--json`，并解析 JSON 结果。
4. 任何失败都应保留原始错误输出，不要吞掉错误。
5. 如需批量操作 EC2，先 `list-tenants` 再 `list-instances`，最后逐个实例执行动作。

## 常见流程

### 查看并启动一台 EC2

1. `lml-tool ec2 list-tenants --json`
2. `lml-tool ec2 list-instances --tenant <tenant_id> --json`
3. `lml-tool ec2 start --tenant <tenant_id> --instance <instance_id> --json`

### 切换网络 profile

1. `lml-tool network interfaces --json`
2. `lml-tool network profiles --json`
3. `lml-tool network apply --profile <profile_id> --interface "<interface_name>" --json`

### 应用代理 profile

1. `lml-tool proxy profiles --json`
2. `lml-tool proxy apply --profile <profile_id> --json`
3. `lml-tool proxy state --json`

### 切换包管理器镜像

1. `lml-tool env profiles --json`
2. `lml-tool env state --json`
3. `lml-tool env apply --manager npm --profile npmmirror --json`

### 扫描并应用镜像 preset

1. `lml-tool mirrors scan --json`
2. `lml-tool mirrors scan --project-dir . --json`（含项目 uv.toml / poetry pyproject / bunfig 层）
3. `lml-tool mirrors config-status --json`
4. `lml-tool mirrors apply --ecosystem npm --preset npm_npmmirror --scope both --json`
5. `lml-tool mirrors backups --ecosystem npm --json`

### 检测 Node / Python / Bun / Git 工具链

1. `lml-tool toolchain node detect --json`
2. `lml-tool toolchain node detect --project-dir . --json`（含项目 `.npmrc` 层）
3. `lml-tool toolchain python detect --json`
4. `lml-tool toolchain python detect --project-dir . --json`（含项目 uv.toml / poetry pyproject 层）
5. `lml-tool toolchain bun detect --json`
6. `lml-tool toolchain bun detect --project-dir . --json`（含项目 `bunfig.toml` 层）
7. `lml-tool toolchain git detect --json`
8. `lml-tool toolchain node install --tool pnpm --yes --json`（需 `--yes` 或 GUI 确认 token）

### nvm-windows 版本切换

1. `lml-tool toolchain node nvm list --json`
2. `lml-tool toolchain node nvm use --version 22.11.0 --yes --json`（需 `--yes` 或 GUI 确认 token）
3. 新开终端运行 `node -v` 验证；应用内检测可能滞后
