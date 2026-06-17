---
title: "refactor: 技术债务清理与工程化加固"
status: superseded
date: 2026-06-10
type: refactor
superseded_by: docs/plans/2026-06-17-001-refactor-full-tech-debt-remediation-plan.md
---

> **已取代**：请参阅 `docs/plans/2026-06-17-001-refactor-full-tech-debt-remediation-plan.md`（2026-06-17 全量技术债清理计划）。

# refactor: 技术债务清理与工程化加固

## Summary

对 lml-tool 进行一轮**不改动产品行为**为主的工程化加固：配置写入原子化、审计日志轮转、Rust/前端巨石文件拆分、MCP 与 CLI 能力对齐、测试与 CI 补强，并清理文档漂移与死依赖。用户已手动完成配置迁移，且**仅目标 Windows**，不做旧配置迁移与跨平台降级 UI。

## Problem Frame

上一轮审查发现：统一 `config.toml` 已落地，但 `lib.rs`（~1850 行）、`app.js`（~3600 行）、`config-editor.js`（~3600 行）、`mcp.rs`（~3400 行）持续膨胀；配置写入无原子保护；测试仅 Rust 8 条 + 前端 2 条冒烟；CI 不在 Windows 上验证；CLI 已有 `env` 子命令但 MCP 未暴露；存在未使用依赖与过时文档。

## Requirements

| ID | 要求 |
|----|------|
| R1 | `unified_config` 写入采用 temp + 校验 + rename，避免并发/中断导致 `config.toml` 损坏 |
| R2 | 审计日志（`operations.log` / `mcp.log`）支持按大小轮转，保留最近若干份 |
| R3 | `lib.rs` 拆分为按域划分的 command 模块，`run()` 仅负责注册与启动 |
| R4 | `app.js` 与 `config-editor.js` 按页面/feature 拆文件，保持现有 `toolRegistry` / `renderFormEditor` 行为不变 |
| R5 | MCP 新增 env 相关工具，与 CLI `env` 子命令能力对齐；工具元数据（ID/名称/描述）单一来源，避免 `get_mcp_tool_categories` 漂移 |
| R6 | 移除未使用的 `zod` 依赖；生产构建启用 minify（保留 sourcemap） |
| R7 | CI 增加 Windows 构建/测试、Rust `clippy` 与 `fmt --check` |
| R8 | 扩充 Rust 单测（原子写入、env MCP/CLI 路径）；前端为 `config-editor` 纯函数补 Vitest |
| R9 | 修正文档与注释漂移（`config.rs`、`desktop-development.md` 等）；废弃 `mcp_tools_*` 字段在读路径保留、写路径不再输出 |
| R10 | 设置页与文档强化敏感字段（AWS/LLM/MCP token）提示；MSI 不写入 PATH 的行为在 README 中明确 |

## Key Technical Decisions

| KTD | 决策 | 理由 |
|-----|------|------|
| KTD-1 | 配置锁采用「同进程 `std::sync::Mutex` + 原子 rename」 | Windows 单用户桌面场景足够；不引入跨进程文件锁复杂度 |
| KTD-2 | `lib.rs` 拆为 `commands/{ec2,network,proxy,env,config,settings,integration,llm}.rs` | 与现有 `ec2.rs` / `network.rs` 领域 mod 对齐；Tauri command 薄层迁出 |
| KTD-3 | MCP 工具元数据集中在 `mcp.rs`（`tool_definitions()` 返回 id/name/desc/schema），`get_mcp_tool_categories` 从该表生成 | 消除三处手写同步 |
| KTD-4 | 前端拆分采用 ES module 懒加载 + 现有 `toolRegistry` | 最小行为变更；不引入新框架 |
| KTD-5 | CI Windows job 跑 `cargo test --lib` + `npm test` + `npm run build`（不跑完整 `tauri build` 以控时长） | PR 阶段验证 Windows 编译；完整安装包仍由 release workflow 负责 |
| KTD-6 | 不删除 Linux 网络代码，但文档声明 **Windows 为唯一支持平台** | 用户明确仅 Windows；保留代码降低回退成本，不做跨平台 UI 降级 |
| KTD-7 | Keychain 存密钥列为 Follow-Up，本计划只做 UI/文档提示 | 投入大、需 OS API 抽象，与当前 refactor 目标分离 |

## Scope Boundaries

**In scope**

- R1–R10 全部
- `audit_log` 重复 match 抽 helper（随 U3/U5 一并做）
- `vite.config.js` minify 与 `package.json` 清理

**Out of scope（用户明确排除）**

- 旧多文件配置（`ec2.toml` 等）自动迁移 — 用户已手动迁移
- macOS/Linux 平台能力检测、UI 禁用、CLI capabilities 输出
- OS Keychain 集成
- CodeMirror 5 → 6 升级
- Tauri E2E / 完整 `tauri build` 进 PR CI
- 删除 Linux 网络实现代码

### Deferred to Follow-Up Work

- Windows Credential Manager 存 AWS/LLM 密钥
- 前端 TypeScript + ESLint 引入
- CodeMirror 6 或更轻量 TOML 编辑器
- MCP HTTP 端到端集成测试（需 test harness 或 mock server）
- MSI 安装器改为可选写入 PATH（`TODO4Human.md` 产品决策，本计划仅文档说明现状）

---

## High-Level Technical Design

### 配置写入原子化

```mermaid
sequenceDiagram
    participant UI as GUI/CLI
    participant UC as unified_config
    participant Lock as write_mutex
    participant FS as filesystem

    UI->>UC: write_section(name, snippet)
    UC->>Lock: lock
    UC->>UC: read_full_value + merge
    UC->>FS: write config.toml.tmp
    UC->>UC: parse validate TOML
    UC->>FS: rename tmp -> config.toml
    UC->>Lock: unlock
```

### 模块拆分拓扑（Rust）

```mermaid
flowchart TB
    lib[lib.rs run + re-exports]
    cmd[commands/]
    domain[ec2 network proxy pkg_env mcp unified_config]
    lib --> cmd
    cmd --> domain
    cli[cli.rs] --> lib
    mcp[mcp.rs] --> domain
```

### MCP 工具注册（目标态）

```mermaid
flowchart LR
    defs[mcp::all_tool_definitions]
    defs --> list[tools/list filter]
    defs --> call[tools/call match]
    defs --> ui[get_mcp_tool_categories]
    defs --> ids[ALL_MCP_TOOL_IDS derived]
```

---

## Implementation Units

### U1. 配置原子写入与写入锁

**Goal:** 满足 R1；消除 read-modify-write 中途失败导致空文件或半写 TOML 的风险。

**Requirements:** R1

**Dependencies:** 无

**Files:**

- `src-tauri/src/unified_config.rs`（修改）
- `src-tauri/src/unified_config.rs` 内 `#[cfg(test)]`（扩展）

**Approach:**

- 模块级 `static WRITE_MUTEX: Mutex<()>` 包裹 `write_full` / `write_full_value`
- 写入流程：`path.tmp` → 校验 TOML → Windows 上 `rename` 覆盖（失败则保留原文件并返回错误）
- `read_full_value` 不受锁阻塞（读多写少）；仅写路径加锁

**Test scenarios:**

- 写入合法 snippet 后 `config.toml` 可解析且内容正确
- 写入非法 TOML 时原 `config.toml` 未被破坏
- `write_section` 合并后其他段（如 `[general]`）保持不变
- 模拟并发两次 `write_section` 不同段，最终文件包含两次变更（串行化成功）

**Verification:** `cargo test --lib unified_config` 全绿；手动在设置页连续保存两个模块无报错。

---

### U2. 审计日志轮转

**Goal:** 满足 R2；防止 `~/.lml-tool/logs/*.log` 无限增长。

**Requirements:** R2

**Dependencies:** 无

**Files:**

- `src-tauri/src/audit.rs`（修改）
- `src-tauri/src/audit.rs` 内测试（新增）

**Approach:**

- 常量：`MAX_LOG_BYTES = 5 * 1024 * 1024`，`MAX_ROTATED = 3`
- 每次 `write_log_line` 前检查大小；超限则 `operations.log` → `operations.log.1` → … 链式 rename，删除最旧
- 保持 JSON Lines 格式与现有 `kind`/`data` 结构不变

**Test scenarios:**

- 日志未超限时 append 行为不变
- 超过 `MAX_LOG_BYTES` 时生成 `.1` 备份且新文件从空开始
- 已有 `.1/.2/.3` 时轮转丢弃最旧

**Verification:** 单元测试通过；本地触发若干 audit 事件后目录文件符合预期。

---

### U3. DevEx 快速清理

**Goal:** 满足 R6；降低包体积与文档误导。

**Requirements:** R6, R9（部分）

**Dependencies:** 无

**Files:**

- `package.json`（移除 `zod`）
- `package-lock.json`（随 npm install 更新）
- `vite.config.js`（`build.minify: true`，保留 `sourcemap: true`）
- `src-tauri/src/config.rs`（注释改为 config.toml）
- `docs/desktop-development.md`（`ALLOWED_CONFIG_FILES` → `unified_config::SECTION_VIRTUAL_FILES`）
- `README.md`（MSI 与 NSIS PATH 行为差异，对应 R10 文档部分）

**Approach:** 确认代码库无 `zod` import 后删除依赖；文档一次性对齐。

**Test scenarios:**

- `npm test` 与 `npm run build` 成功
- 构建产物体积不大于改前（期望减小）

**Verification:** CI frontend job 绿。

---

### U4. audit 命令结果 helper

**Goal:** 减少 `lib.rs`（及拆分后 commands）中重复的 Ok/Err + `audit_log` match 块。

**Requirements:** R3（前置整理）

**Dependencies:** 无

**Files:**

- `src-tauri/src/audit.rs` 或新建 `src-tauri/src/commands/audit_helpers.rs`

**Approach:**

- 提供 `fn audit_command_result<T, E: Display>(kind: &str, ctx: Value, result: Result<T, E>) -> Result<T, String>` 
- 成功/失败统一写 `operations.log` 并 map error 为 `String`
- 首批替换 3–5 个典型 command 验证模式，其余在 U5 迁移时批量替换

**Test scenarios:**

- helper 对 `Ok(())` 写入 status ok
- helper 对 `Err("msg")` 写入 status error 且返回 `msg`

**Verification:** 编译通过；抽样 command 行为不变。

---

### U5. 拆分 lib.rs 为 commands 模块

**Goal:** 满足 R3；`lib.rs` 降至 <400 行（注册 + `run()` + 少量 re-export）。

**Requirements:** R3, R4（间接，为前端拆分减负）

**Dependencies:** U4

**Files:**

- `src-tauri/src/lib.rs`（大幅缩减）
- `src-tauri/src/commands/mod.rs`（新建）
- `src-tauri/src/commands/ec2.rs`
- `src-tauri/src/commands/network.rs`
- `src-tauri/src/commands/proxy.rs`
- `src-tauri/src/commands/env.rs`
- `src-tauri/src/commands/config.rs`
- `src-tauri/src/commands/settings.rs`（general、MCP、integration、skill）
- `src-tauri/src/commands/nav.rs`（nav、webstack、pdf）
- `src-tauri/src/commands/llm.rs`
- `src-tauri/src/models/` 或各 command 文件内 DTO（`GeneralSettings`、`NavGroupDto` 等）

**Approach:**

- 每个文件：`#[tauri::command]` + 对应 `pub fn cli_*` 保留在同一域或 `cli/adapters.rs`
- `run()` 的 `generate_handler![...]` 改为 `commands::ec2::list_ec2_instances` 等完整路径
- `McpState`、`PdfPickAllowlist` 留在 `lib.rs` 或 `state.rs`
- 不改变对外 Tauri 命令名与参数

**Patterns to follow:** 现有 `ec2.rs` 的 `*_impl` 共用模式；`docs/项目规范.md` 审计要求。

**Test scenarios:**

- `cargo test --lib` 全绿
- `cargo build` 桌面与 CLI bin 均成功
- 手工：`tauri dev` 下 EC2/网络/设置页 invoke 正常

**Verification:** 行数目标达成；无 command 注册遗漏。

---

### U6. MCP env 工具与元数据单一来源

**Goal:** 满足 R5；CLI/MCP/GUI 对 env 能力一致。

**Requirements:** R5

**Dependencies:** U5（categories 命令迁出后改一处）

**Files:**

- `src-tauri/src/mcp.rs`（扩展）
- `src-tauri/src/commands/settings.rs` 或 `mcp/catalog.rs`（`get_mcp_tool_categories` 改为读 catalog）
- `src-tauri/src/samples/lml_cli_skill.md`（可选：补充 env MCP 工具说明）
- `docs/项目规范.md` 或 `docs/配置/env.md`（MCP env 工具列表）

**Approach:**

- 新增工具 ID（建议）：
  - `env_list_profiles`
  - `env_get_state`
  - `env_apply_profile`
- 在 `all_tools_definitions()` 增加 schema；`handle_tools_call` 调用现有 `pkg_env::*`
- `ALL_MCP_TOOL_IDS` 改为从 definitions 派生或静态断言一致
- 更新 `category_slices_cover_all_tool_ids` 测试增加 env 分类

**Test scenarios:**

- 新工具 ID 出现在 `tools/list`（MCP 启用且未过滤时）
- `env_apply_profile` 调用走 `pkg_env::apply_env_profile`（Windows 上可用 mock 配置目录测试解析路径）
- category 测试覆盖 env 切片

**Verification:** MCP 设置页显示 env 分类；手动 JSON-RPC `tools/list` 含新工具。

---

### U7. Rust 测试扩充

**Goal:** 满足 R8（Rust 部分）。

**Requirements:** R8

**Dependencies:** U1, U6

**Files:**

- `src-tauri/src/unified_config.rs`
- `src-tauri/src/mcp.rs`
- 新建 `src-tauri/tests/cli_smoke.rs` 或 `src-tauri/src/cli.rs` 内 `#[cfg(test)]`

**Approach:**

- U1 原子写入测试（见 U1）
- CLI：`lml-tool config path --json` 结构 smoke（可设 `TEST_HOME_DIR` 或 temp config dir）
- MCP：纯函数测试 tool catalog 完整性（id 唯一、schema 合法 JSON）

**Test scenarios:**

- CLI `--help` 各子命令存在
- env 工具 definition 的 required 字段与 CLI 参数一致

**Verification:** `cargo test --lib` 与 `cargo test --test cli_smoke`（若独立）绿。

---

### U8. CI 加固（Windows + clippy + fmt）

**Goal:** 满足 R7。

**Requirements:** R7

**Dependencies:** U1–U7 代码稳定后合入

**Files:**

- `.github/workflows/ci.yml`

**Approach:**

- 新增 job `rust-windows`：`windows-latest`，`cargo test --lib`，`cargo clippy -- -D warnings`（允许首次引入时 fix warnings）
- 现有 `rust-lib` job 增加 `cargo fmt --check`
- frontend job 不变；可选在 windows job 也跑 `npm ci && npm test && npm run build`

**Test scenarios:**

- PR 触发 CI 三 job 均绿

**Verification:** 本地 `cargo clippy` 无 warning 后 push 验证。

---

### U9. 拆分 config-editor.js

**Goal:** 满足 R4（编辑器部分）。

**Requirements:** R4

**Dependencies:** 无（可与 U5 并行）

**Files:**

- `src/config-editor.js`（保留 re-export 入口，<100 行）
- `src/config-editor/raw.js`（`createRawEditor`、`parseTomlSafe`、`stringifyToml`）
- `src/config-editor/forms/ec2.js`
- `src/config-editor/forms/nav.js`
- `src/config-editor/forms/network.js`
- `src/config-editor/forms/proxy.js`
- `src/config-editor/forms/env.js`
- `src/config-editor/forms/index.js`（`renderFormEditor` 分发）

**Approach:**

- 对外 export 不变：`app.js` 继续 `from "./config-editor.js"` 导入同名符号
- 表单间共享 `esc`、`envFieldRowHtml` 等放 `src/config-editor/shared.js`

**Patterns to follow:** `docs/配置/配置编辑规范.md` 新 feature 注册清单。

**Test scenarios:**

- Vitest：`parseTomlSafe` 非法输入返回 null/错误对象
- `stringifyToml` roundtrip 与 smoke test 一致

**Verification:** 设置页各模块 Editor 模式保存成功。

---

### U10. 拆分 app.js 为页面模块

**Goal:** 满足 R4（主 UI）；`app.js` 保留壳层 <500 行。

**Requirements:** R4

**Dependencies:** U9（可选并行，但合并前需解决 import 路径）

**Files:**

- `src/app.js`（壳：init、layout、toolRegistry、switchTool）
- `src/app/pages/home.js`
- `src/app/pages/ec2.js`
- `src/app/pages/network.js`
- `src/app/pages/nav.js`
- `src/app/pages/pdf.js`
- `src/app/pages/settings.js`
- `src/app/webstack.js`（镜像导航共用逻辑，若体积大可独立）

**Approach:**

- `toolRegistry` 注册改为静态 import 各 `renderXxx` 或保持 lazy dynamic import
- 全局状态（theme、webstack cache）保留在壳层或通过 `meta.js` 事件总线
- 不改变 DOM 结构、CSS class、Tauri invoke 命令名

**Test scenarios:**

- 手动：各侧栏工具切换、设置页保存、EC2 列表加载
- 构建无 circular dependency 警告

**Verification:** `npm run build` 成功；主要用户路径冒烟通过。

---

### U11. 前端 Vitest 扩充

**Goal:** 满足 R8（前端部分）。

**Requirements:** R8

**Dependencies:** U9

**Files:**

- `tests/config-editor.parse.test.mjs`
- `tests/config-editor.env-form.test.mjs`（可选，测纯 HTML 生成函数的输入边界）
- `vite.config.js`（include 已覆盖 `tests/**`）

**Test scenarios:**

- `parseTomlSafe('')` / 非法 TOML / 合法 `[general]` 段
- env 表单 helper：空 profile、含 secret 字段时不泄漏到非 password input（若可测）

**Verification:** `npm test` ≥5 个用例且稳定。

---

### U12. 废弃字段与敏感信息提示

**Goal:** 满足 R9、R10。

**Requirements:** R9, R10

**Dependencies:** U5, U10

**Files:**

- `src-tauri/src/models/general.rs` 或 settings 模块：`save_general_settings` 写盘时不再序列化 `mcp_tools_ec2/network/proxy`（读仍兼容）
- `src/app/pages/settings.js`：MCP/AWS/LLM 区域增加简短安全提示文案
- `docs/项目规范.md`：补充「Windows 为唯一官方支持平台」
- `README.md`：MSI vs NSIS PATH；敏感信息存储说明

**Approach:**

- 使用 `#[serde(skip_serializing)]` 或写前 strip 废弃字段
- UI 提示为一行 muted text，不阻断操作

**Test scenarios:**

- 加载含旧 `mcp_tools_ec2=false` 的配置仍能正确推导 `effective_mcp_tool_ids`
- 保存 general 后新文件不含废弃键

**Verification:** 旧配置样本 roundtrip 测试通过。

---

## Phased Delivery

| 阶段 | Units | 说明 | 可独立合并 |
|------|-------|------|------------|
| **P1 安全底座** | U1, U2, U3 | 配置与日志；低风险 | ✅ 建议首 PR |
| **P2 Rust 结构** | U4, U5, U6, U7 | 拆分 + MCP | ✅ 第二 PR |
| **P3 质量门禁** | U8 | CI | 依赖 P2 |
| **P4 前端结构** | U9, U10, U11 | 拆分 + 测试 | 可与 P2 并行 |
| **P5 收尾** | U12 | 文档与废弃字段 | 最后 |

---

## Risks & Dependencies

| 风险 | 缓解 |
|------|------|
| U5/U10 拆分引入 command 注册遗漏 | 对照 `generate_handler` 与 `toolRegistry` 清单做 checklist |
| U5 拆分导致 MCP/CLI 链接错误 | 保持 `pub use` 与 `cli_*` 签名不变；全量 `cargo test` |
| Windows rename 覆盖行为与 Unix 差异 | U1 测试在 Windows CI job 跑 |
| minify 破坏 CodeMirror/pdf.js | 构建后手动打开设置页 Raw 模式与 PDF 页验证 |
| MCP 新增 env 工具扩大攻击面 | 沿用现有 MCP auth；审计 `mcp.log` |

---

## Assumptions

- 用户生产环境为 **Windows**，Linux/macOS 代码保留但不保证功能
- 所有配置已在 `config.toml`，无需自动迁移
- 本计划不要求单 PR 完成，按 Phased Delivery 分批合并即可

---

## Verification（整体验收）

1. `npm test` 与 `cargo test --lib` 通过
2. Windows CI job 绿（含 clippy）
3. 设置页连续保存 network + ec2 段，`config.toml` 完整
4. MCP `tools/list` 含 env 工具；CLI `env profiles --json` 正常
5. `lib.rs` + `app.js` 行数显著下降（各 <500 行壳层）
6. README 与 `desktop-development.md` 无已知过时引用
