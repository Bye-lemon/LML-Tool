---
title: "refactor: 全量技术债清理与架构收敛"
status: completed
date: 2026-06-17
type: refactor
supersedes: docs/plans/2026-06-10-001-refactor-technical-debt-plan.md
---

# refactor: 全量技术债清理与架构收敛

## Summary

在 React + shadcn UI 迁移已基本完成后，对 lml-tool 进行**分阶段、可验证**的全量技术债清理：先安全与快速 wins，再统一前端模式与测试基线，最后完成 config-editor React 化与 Rust 模块拆分。本计划**更新并取代** `2026-06-10-001` 中已过时的体量描述（`lib.rs`/`mcp.rs` 已拆分），并纳入 2026-06-17 扫描新发现的债务项。

## Problem Frame

当前代码库处于「新 UI 壳层 + 旧配置编辑器 JS 双栈」过渡态：shadcn 页面与 `Spinner`/`PageSkeletons` 已统一加载体验，但 config-editor 仍用 `innerHTML` 表单、`legacy-compat.css` 全局依赖；Base64 写入无路径沙箱；测试几乎空白；`sonner`/Radix/CM5 等依赖冗余；`pkg_env.rs`/`commands/settings.rs` 仍为巨石模块。

## Requirements

| ID | 要求 |
|----|------|
| R1 | Base64/文本写入命令仅允许 save dialog 登记的路径（读写 allowlist 对称） |
| R2 | 移除死代码与未用依赖（CM5、`LoadingBlock`、未用 Radix 包） |
| R3 | 前端错误/确认/通知模式统一（`EmptyState`、`ConfirmProvider`、`sonner`） |
| R4 | 建立测试基线：Rust `file_base64` allowlist、MCP 鉴权；前端 TOML 与关键 hook 测试 |
| R5 | config-editor 表单逐段 React 化，最终删除 `legacy-compat.css` |
| R6 | 拆分 `pkg_env.rs`、`commands/settings.rs`；集成目标配置化 |
| R7 | 引入 ESLint + 收紧 TS unused；提供类型化 `invoke` 封装 |
| R8 | 同步 `desktop-development.md`、旧债务计划 status；关闭 `TODO4Human.md` 待决项或文档化 |
| R9 | MCP `?token=` query  deprecate；敏感字段 UI 提示强化 |
| R10 | `app/*.js` 逐步 TypeScript 化（tray、webstack、page-agent） |

## Key Technical Decisions

| KTD | 决策 | 理由 |
|-----|------|------|
| KTD-1 | 写入 allowlist 与 `FilePickAllowlist` 对称，独立 `FileSaveAllowlist` | 最小改动；不引入全盘路径沙箱策略 |
| KTD-2 | config-editor 按配置段迁移（proxy → network → nav → ec2 → env） | env 表单最复杂，放最后 |
| KTD-3 | 保留 `sonner` 并统一 toast，不新增通知方案 | 已安装且 `<Toaster />` 已挂载 |
| KTD-4 | OS Keychain 存密钥仍为 Follow-Up | 投入大；本计划只做 UI 警告 + 文档 |
| KTD-5 | ESLint flat config + `typescript-eslint` + `react-hooks` | 与 Vite/React 19 生态一致 |
| KTD-6 | 分 6 个 Phase 交付，每 Phase 独立可 merge | 降低全量改造风险 |

## Scope Boundaries

**In scope:** R1–R10（分阶段）

**Out of scope:**
- macOS/Linux 平台支持
- Tauri E2E / 完整 `tauri build` 进 PR CI
- page-agent 移除（仅文档化信任边界）

### Deferred to Follow-Up Work

- Windows Credential Manager 集成
- MCP HTTP 端到端集成测试 harness
- MSI 安装器 PATH 行为产品决策（见 `TODO4Human.md`）
- framer-motion 等额外动画库

---

## High-Level Technical Design

### 分阶段依赖

```mermaid
flowchart LR
  P0[Phase 0 快速清理] --> P1[Phase 1 安全加固]
  P1 --> P2[Phase 2 前端一致性]
  P2 --> P3[Phase 3 测试基线]
  P3 --> P4[Phase 4 config-editor React 化]
  P4 --> P5[Phase 5 Rust 拆分]
  P5 --> P6[Phase 6 工具链与文档]
```

### 写入 allowlist 流程

```mermaid
sequenceDiagram
    participant UI as FileBase64Page
    participant Dialog as pick_save_file_for_decode
    participant AL as FileSaveAllowlist
    participant W as write_base64_to_file
    UI->>Dialog: 用户选择保存路径
    Dialog->>AL: sync_save_allowlist(path)
    UI->>W: path + payload
    W->>AL: 校验 canonical path
    W->>W: fs::write
```

---

## Implementation Units

### U1. Phase 0 — 快速清理与依赖瘦身

**Goal:** 删除确认的死代码与未用 npm 包，修正明显 UX/文案错误。

**Requirements:** R2

**Files:**
- `package.json`, `package-lock.json`
- `src/config-editor.js`, `src/config-editor/raw.js`（删除或剥离 CM5）
- `src/components/layout/LoadingBlock.tsx`（删除）
- `src/pages/settings/McpSettings.tsx`
- `src/pages/settings/AgentIntegrationSettings.tsx`
- `src/pages/settings/ConfigEditorPanel.tsx`

**Approach:**
- `ConfigEditorPanel` 已从 `toml.js` 导入 TOML 函数；移除 `createRawEditor` 与 `codemirror@5`
- `AgentIntegrationSettings` 错误/空态改用 `EmptyState`
- `ConfigEditorPanel` 的 `window.confirm` 改用 `ConfirmProvider`
- 修正 MCP Token 生成文案

**Test scenarios:**
- `npm run build` 通过
- `npm test` 通过
- config-editor parse 测试仍绿

**Verification:** 构建与现有 Vitest 全绿；`grep codemirror` 无 CM5 引用。

---

### U2. Phase 1 — Base64 写入 allowlist

**Goal:** 读写路径策略对称，阻止任意路径写入。

**Requirements:** R1

**Dependencies:** U1

**Files:**
- `src-tauri/src/app_state.rs`
- `src-tauri/src/commands/file_base64.rs`
- `src-tauri/src/lib.rs`
- `src/pages/FileBase64Page.tsx`（确保 save 流程先 pick 再 write）

**Approach:**
- 新增 `FileSaveAllowlist` + `sync_file_save_allowlist` command
- `pick_save_file_for_decode` 返回前登记路径
- `write_base64_to_file` / `write_text_to_file` 校验 allowlist
- 前端 `saveEncodedText` / decode save 仅使用 dialog 返回路径

**Test scenarios:**
- 未登记路径写入 → Err
- 登记路径写入 → Ok
- 路径规范化（大小写/分隔符）一致

**Verification:** `cargo test file_base64` + 手动 Base64 页保存流程。

---

### U3. Phase 2 — 前端模式统一

**Goal:** 错误、确认、通知三件套一致。

**Requirements:** R3

**Dependencies:** U1

**Files:**
- `src/lib/toast.ts`（薄封装）
- `src/App.tsx`
- 各 settings 页 save status 字符串
- `src/pages/NavPage.tsx`（`open_url` catch）
- `src/pages/FileBase64Page.tsx`（修复 hooks deps）

**Approach:**
- `toast.success/error` 替代 inline status（GeneralSettings、McpSettings、ConfigEditorPanel）
- NavPage 打开链接失败时 `showAlert`
- 移除 `legacy-compat.css` 中 `.error`/`.loading`/`.empty` 的唯一引用后再删对应规则

**Verification:** 设置保存/失败均 toast；无 `className="error"` 残留。

---

### U4. Phase 3 — 测试基线

**Goal:** 关键路径有自动化覆盖。

**Requirements:** R4

**Dependencies:** U2

**Files:**
- `src-tauri/src/commands/file_base64.rs`（`#[cfg(test)]`）
- `src-tauri/src/mcp.rs`（鉴权单测）
- `tests/` 扩展现有 Vitest

**Test scenarios:** 见 U2 + MCP token header 拒绝/接受。

**Verification:** `cargo test` + `npm test` CI 绿。

---

### U5. Phase 4 — config-editor React 化

**Goal:** 五段配置表单迁为 React 组件，删除 JS 表单与 `legacy-compat.css`。

**Requirements:** R5

**Dependencies:** U3

**Files:**
- `src/pages/settings/config-forms/`（新建）
- `src/pages/settings/ConfigEditorPanel.tsx`
- 删除 `src/config-editor/forms/*.js`
- `src/index.css`, `src/legacy-compat.css`

**Approach:** 按 proxy → network → nav → ec2 → env 顺序迁移；每段迁移后删对应 legacy CSS 块。

**Verification:** 各配置段 Raw/Editor 切换、保存、Secret 眼睛按钮行为不变。

---

### U6. Phase 5 — Rust 模块拆分

**Goal:** 降低 `pkg_env.rs`、`commands/settings.rs` 维护成本。

**Requirements:** R6

**Dependencies:** U4

**Files:**
- `src-tauri/src/env/`（从 pkg_env 拆出）
- `src-tauri/src/commands/integration/`（从 settings 拆出）

**Verification:** `cargo clippy` 无新增 warning；现有测试绿。

---

### U7. Phase 6 — 工具链、类型化 invoke、文档

**Goal:** 长期可维护性。

**Requirements:** R7, R8, R9, R10

**Dependencies:** U5, U6

**Files:**
- `eslint.config.js`, `tsconfig.json`
- `src/lib/tauri-commands.ts`
- `docs/desktop-development.md`
- `docs/plans/2026-06-10-001-refactor-technical-debt-plan.md`（标记 superseded）
- `src/app/*.ts`（逐步迁移）

**Verification:** ESLint CI job；文档与 `lib.rs`/`commands/` 结构一致。

---

## Risks & Dependencies

| 风险 | 缓解 |
|------|------|
| config-editor React 化回归 | 每段迁移 + characterization 测试 + 手动验收清单 |
| 写入 allowlist 破坏 save 流程 | 单测 + FileBase64Page 集成手动测 |
| 全量改造 scope creep | 严格按 Phase 合并；Follow-Up 明确 defer |

## Completion (2026-06-17)

| Phase | 状态 |
|-------|------|
| 0–3 | ✅ 快速清理、安全、toast、测试基线 |
| 4 | ✅ config-editor 全 React 化；自定义 env 项目；删除 `legacy-compat.css` |
| 5 | ✅ `pkg_env` → `env/`；`settings.rs` → `settings/` + `integration/` |
| 6 | ✅ ESLint CI、`tauri-commands.ts`、`app/*.ts`、`desktop-development.md`、MCP `?token=` 弃用 |


- 2026-06-17 代码库技术债扫描（对话上下文）
- 既有计划 `docs/plans/2026-06-10-001-refactor-technical-debt-plan.md`（部分已完成：lib 拆分、原子写入、CI）
