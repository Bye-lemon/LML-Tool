# Skill 管理

入口：**Agent 管理 → Skill 管理**，路由 `/agent/skills`。管理本机技能仓库的清单、校验、分发与导出。

## 数据模型

仓库根默认 `D:\PlayGround\lml-skills-registry`，可在页面「更换仓库」改，覆盖写进 `%USERPROFILE%\.lml-tool\skill-registry.json`；解析顺序为显式参数 → 覆盖配置 → 环境变量 → 默认值。

| 项             | 位置                                  | 作用                                       |
| -------------- | ------------------------------------- | ------------------------------------------ |
| `own/`         | `<root>/own/<name>/SKILL.md`           | 自研技能                                   |
| `vendor/`      | `<root>/vendor/<name>/SKILL.md`        | 第三方引入                                 |
| `local/`       | `<root>/local/<name>/SKILL.md`         | 本机草稿                                   |
| `sources.json` | 仓库根                                | 上游来源：`url`、`owner`、`ref`、`license` |
| `lock.json`    | 仓库根                                | 文件数与字节数基线，用于判断内容漂移       |

校验结果分两级：**错误**（如 `name-mismatch`、`missing-description`、`invalid-json`）计入「校验错误」；**提示**（如 `lock-drift`）单独计数。「问题」列只显示错误数，提示在详情里逐条列出。不属于单个技能的问题（如登记表损坏）单独汇总为仓库级问题。

## 分发

五个目标取自 Harness 注册表（`%USERPROFILE%\.lml-tool\harnesses.json` 的 `skillsDir` 可覆盖）：AI4SE `~/.ai4se/skills`、Codex `~/.codex/skills`、Claude Code `~/.claude/skills`、WorkBuddy `~/.workbuddy/skills`、OpenCode `~/.config/opencode/skills`。技能目录不存在的目标仍列出，但分发与清理断链都会跳过，报告里按目标逐条写明；分发对话框把这类目标置灰，不预先勾选。分发通过 Win32 `FSCTL_SET_REPARSE_POINT` 建立目录 junction，**不复制文件**；撤销只删链接，不删仓库内容。

每个目标的链接状态：

| 状态   | 含义                                   |
| ------ | -------------------------------------- |
| 已链接 | 指向本仓库内该技能                     |
| 未链接 | 目标位置没有同名项                     |
| 指向他处 | 链接存在，但指向仓库外或别的目录     |
| 冲突   | 目标位置是真实目录，或无法安全替换     |
| 断链   | 链接指向的路径已不存在                 |

**所有权规则**：指向仓库外的链接视为其他工具（例如 cc-switch）的资产。分发遇到它只报冲突，不覆盖；撤销遇到它跳过；清理断链也不碰。同名技能归谁由人决定，工具不做静默裁决。改指仓库内的链接（例如技能从 own 移到 vendor）走临时名 + 备份交换，任一步失败回滚，旧链接保持可用。

**清理断链**只删除同时满足三个条件的项：是目录联接、指向仓库根之内、目标路径已不存在。真实目录、指向仓库外的链接、指向仍存在目录的链接都不动。

## 从 Harness 导入

候选来自五台 Harness 的技能目录：一层子目录里带 `SKILL.md` 的那些，同一技能出现在多个 Harness 时各算一条。导入把源目录复制到 `local/<name>`，并在 `sources.json` 登记 `owner=registry`、`class=local`、`note=从 <Harness> 导入`。仓库任何档已有同名技能、或 `local/<name>` 已存在时按冲突处理，目标位置保持原状。

四类源直接拦下：目录名不合规（小写字母或数字开头，只含小写字母、数字与连字符）、缺 `SKILL.md`、源是目录联接（内容属于其他工具）、源位于技能仓库内。frontmatter 缺 `name` 时按目录名登记；`name` 与目录不一致、或缺 `description` 时拦下。

复制先写同卷暂存目录再整目录改名，任一步失败都删掉已复制的目录；`sources.json` 写入失败同样回滚，登记表保持原字节。

## 导出

多选技能导出 `tar.gz`，归档内保留 `<class>/<name>/<相对路径>` 层级，技能内容原样打包。先写同目录 `.part`，成功后才替换目标文件；失败不会截断已有归档。

## 代码位置

- Rust：`src-tauri/src/commands/skill_registry/{mod,repo,link,export,import}.rs`
- 前端：`src/pages/agent/skills/`、`src/lib/skill-registry/api.ts`
- IPC：`skill_registry_config`、`skill_registry_set_root`、`skill_registry_snapshot`、`skill_registry_link`、`skill_registry_unlink`、`skill_registry_prune`、`skill_registry_export`、`skill_registry_import_candidates`、`skill_registry_import`
