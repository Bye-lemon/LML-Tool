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

候选来自五台 Harness 的技能目录：一层子目录里带 `SKILL.md` 的那些，同一技能出现在多个 Harness 时各算一条。导入把源目录复制到 `local/<name>`，并在 `sources.json` 登记 `owner=registry`、`class=local`、`note=从 <Harness> 导入：<源目录>（<日期>）`。仓库任何档已有同名技能、或 `local/<name>` 已存在时按冲突处理，目标位置保持原状。

四类源直接拦下：目录名不合规（小写字母或数字开头，只含小写字母、数字与连字符）、缺 `SKILL.md`、源是目录联接（内容属于其他工具）、源位于技能仓库内。frontmatter 缺 `name`、`name` 与目录不一致、`name` 大小写不同、或缺 `description`，一律拦下——判定口径与仓库扫描一致，避免「导入成功但仓库立刻报错」。

复制先写同卷暂存目录再整目录改名，任一步失败都删掉已复制的目录；`sources.json` 写入失败同样回滚，登记表保持原字节。

## 导出

多选技能导出 `tar.gz`，归档内保留 `<class>/<name>/<相对路径>` 层级，技能内容原样打包。先写同目录 `.part`，成功后才替换目标文件；失败不会截断已有归档。

## 添加上游技能

输入四项：仓库地址、仓库内子路径（留空表示仓库根）、技能名（留空取子路径末段，根路径取仓库名）、许可说明（留空写「见上游仓库」），另有可选的 ref。仓库地址接受 `https://github.com/owner/repo`、`git@github.com:owner/repo.git`、`owner/repo` 三种写法，带凭据的地址直接拒绝——它会原样落进 `sources.json`。

流程是浅克隆（depth 1、120 秒超时、临时目录用完即删）→ 取 HEAD 提交作 `upstream_ref` → 校验子路径在克隆目录内且含 `SKILL.md`、frontmatter 的 `name` 与技能名一致 → 复制到 `vendor/<name>.partial-<随机>` 再改名 → 写登记表。任一步失败都删掉已复制的目录，目标位置保持原状。

两条登记各自原子写，任一失败都回滚：已写的登记还原，已复制的目录删除。不会留下有目录无登记、或有登记无目录的半成品。

## 从本地目录导入

与「从 Harness 导入」的差别只在来源：这里接受任意绝对路径的技能目录，落到 `local/<name>`，`note` 记下来源路径与日期。拒绝条件一致——目录名不合规、缺 `SKILL.md`、`name` 与目录不一致、源在仓库根内、单技能超 10 MB、Markdown 里命中密钥正则、任一档已有同名。

## 记录基线

`lock.json` 记录文件数与字节数；内容变化后快照报 `lock-drift`。详情页的「记录基线」按当前内容重算这两个值并更新 `migrated_at`，**不改** `skm_sha256` 与 `upstream_ref`。本工具不写 `skm_sha256`：该字段的算法未核实（仓库自带的 `scripts/verify.ps1` 也不校验它），写一个假摘要比留空更糟。新增条目的 `skm_sha256` 为空，详情页显示为「—」。

## 检查更新

上游视图的「检查更新」按 `sources.json` 的 `upstream.url` 归组，每个仓库浅克隆一次（`--depth 1 --single-branch --no-tags`，180 秒超时，最多 4 个仓库并行，临时目录用完即删）。技能目录先取 `upstream.path`；该目录里没有 `SKILL.md` 时，在克隆结果里按 frontmatter 的 `name` 找同名技能目录（跳过 `.git` 与 `node_modules`），找不到则记「未记录」。取到目录后统计文件数与字节数，与 `lock.json` 的记录比：

| 结论     | 含义                                                         |
| -------- | ------------------------------------------------------------ |
| 已是最新 | 上游内容与 lock 记录一致（ref 为空或等于上游 HEAD）          |
| 可更新   | 上游文件数或字节数与记录不同；内容一致但 HEAD 变了也算         |
| 未记录   | `lock.json` 没有该技能条目，无法判断                         |
| 无法访问 | 克隆失败、子路径不存在或越界，附 `git` 输出末两行            |

检查不改两本登记表，只下载到临时目录。「可更新」只比较文件数与字节数，不看逐文件差异；本地内容漂移由 `lock-drift` 单独报，两者可同时成立。两本登记表有一本读不出来时不逐条猜 `未记录`，直接报错说明。

首次检查大仓库会有明显等待：`larksuite/cli`、`tw93/Kami` 这类仓库单次浅克隆需要 40–80 秒。克隆会按本机 `core.autocrlf` 转换换行，字节数因此可能与上游提交记录不同；仓库内容本身就是克隆来的，通常自洽，但改过这项配置后首次检查可能整片报「可更新」，属正常偏差。

## 代码位置

- Rust：`src-tauri/src/commands/skill_registry/{mod,repo,link,export,import,upstream,version,update}.rs`
- 前端：`src/pages/agent/skills/`、`src/lib/skill-registry/api.ts`
- IPC：`skill_registry_config`、`skill_registry_set_root`、`skill_registry_snapshot`、`skill_registry_link`、`skill_registry_unlink`、`skill_registry_prune`、`skill_registry_export`、`skill_registry_import_candidates`、`skill_registry_import`、`skill_registry_add_upstream`、`skill_registry_import_path`、`skill_registry_record_baseline`、`skill_registry_check_updates`
