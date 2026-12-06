# 依赖审计与升级

本文记录依赖漏洞的处理方式、审计命令与环境限制，供后续升级时复用。

## 每周审计

```powershell
# npm：镜像 registry.npmmirror.com 不实现 audit API，必须显式指定官方源
npm audit --registry=https://registry.npmjs.org
npm audit --omit=dev --registry=https://registry.npmjs.org

# Rust：CI 已安装 cargo-audit，本地可 cargo install cargo-audit --locked 后运行
cargo audit --file src-tauri/Cargo.lock
```

CI（`.github/workflows/ci.yml`）在每次推送时运行 `npm audit --audit-level=high` 与 `cargo audit`；Dependabot 每周一组 minor/patch 升级 PR（`.github/dependabot.yml`）。

## 环境限制

- DSH 沙箱内 `cargo update/fetch` 走 Windows schannel 会报 `SEC_E_NO_CREDENTIALS`，需要一次完全访问才能联网更新锁文件；普通终端无此问题。
- `npm view` / `npm update` 在沙箱内需要把 `npm_config_cache` 指向工作区，否则缓存目录写入被拒。
- `atomic_file` / `ssh_config` 中依赖 `ReplaceFileW` 的 3 个测试在部分受限会话里会因 `0x80070005 拒绝访问` 失败；CI 的 GitHub Windows runner 不受影响，排查时先用工作区 TEMP 复跑再判断。

## 已回填的安全修复（不随版本号体现）

这些 crate 通过 `[patch.crates-io]` 指向 `src-tauri/vendor/`，版本号保持上游原值，Dependabot / cargo-audit 仍会按旧版本报 advisory，因此需要显式 ignore：

| crate | 版本   | advisory          | 补丁说明                                                           |
| ----- | ------ | ----------------- | ------------------------------------------------------------------ |
| glib  | 0.18.5 | RUSTSEC-2024-0429 | `src-tauri/vendor/glib/LML-PATCH.md`，回填上游 VariantStrIter 修复 |
| lru   | 0.16.4 | RUSTSEC-2026-0253 | `src-tauri/vendor/lru/LML-PATCH.md`，回填 pop panic 安全修复       |

移除条件分别写在各自的 `LML-PATCH.md`：Tantivy 接受 lru >= 0.18.2、Tauri 上移到 gtk-rs 0.20 之后删除补丁与 ignore。忽略项带到期复核日期，到期后重新评估。

## 升级步骤

1. npm：优先 `npm update <pkg> --registry=https://registry.npmjs.org`（保持 semver 范围）；需要跨大版本时用 `npm install <pkg>@<version>` 并更新 package.json。
2. Rust：`cargo update -p <crate> --precise <version>`；主版本升级单独提交。
3. 每次升级必须跑：`npm run typecheck`、`npm run lint:ci`、`npm run lint:compiler`、`npm run format:check`、`npm test`、`npm run build`、`cargo check`、`cargo clippy --lib --tests -- -D warnings`、`cargo test --lib`。
4. Rust 依赖变更后按仓库约定打一次 MSI：`npx tauri build --bundles msi`。

## 当前忽略项（2027-06-30 复核）

- `RUSTSEC-2026-0253`（lru 0.16.4）：已回填 pop panic 修复，Tantivy 仍要求 0.16。
- `RUSTSEC-2024-0429`（glib 0.18.5）：已回填 VariantStrIter 修复，Tauri 的 GTK 绑定仍为 0.18。

忽略同时写在 `.cargo/audit.toml`（cargo-audit）与 `.github/dependabot.yml`（Dependabot cargo）。到期后重新评估；Tantivy 接受 lru >= 0.18.2、Tauri 上移 gtk-rs 0.20 时删除 vendor 补丁与两处 ignore。

## 本轮处理进度

| 阶段            | 结果                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| P0 npm 生产依赖 | `npm audit --omit=dev` 6 → 0（zod 4.6.7、react-router-dom 7.18.7）                                              |
| P1 npm 开发依赖 | 全量 `npm audit` 29 → 0（vite 8.4.1、vitest 5.1.2、typescript-eslint 8.74.0、cross-spawn 7.1.2、undici 7.30.5） |
| P2 Rust 补丁级  | OSV 真实告警 47 → 13（rustls 组、tokio、url、cookie、ctutils、zstd 组、quinn、rustix）                          |
| P3 zip          | 2.4.2 → 9.0.5（write API 兼容，无源码改动），单独提交 1cf30c4                                                   |
| P3 rusqlite     | 0.32.1 → 0.41.1 / libsqlite3-sys 0.30.1 → 0.39.1，usize/u64 读写改 i64 显式转换，单独提交 1a76faf               |
| P3 lru/glib     | 保留 vendor 补丁并加 audit/Dependabot ignore                                                                    |
| P4 守卫         | `.github/dependabot.yml` 每周分组；CI 已有 npm audit 与 cargo audit 步骤                                        |

## 剩余待办

- 最终 OSV 扫描：真实告警 47 → 3，全部来自已回填补丁的 glib / lru（即上方 ignore 项），其余依赖清零。
- 复测：`cargo test --lib` 559 通过、3 个 `ReplaceFileW` 用例在受限会话因 `0x80070005` 失败（工作区 TEMP 复跑同样失败，CI 的 GitHub Windows runner 不受影响）；npm 侧 313 文件 1839 通过。
- MSI 打包：release 构建成功（`src-tauri/target/release/lml-tool-desktop.exe`），但 `light.exe` 在受限会话报 `LGHT0001：客户端没有所需的特权`（创建带 ACL 临时目录失败）。按仓库约定需一次完全访问后执行 `npx tauri build --bundles msi`；本次会话审批不可用，未产出包含本次升级的安装包。
- 审计数字以本地命令为准：GitHub Dependabot 的计数按「告警 × 清单」合并 GHSA/RUSTSEC，与本地清单口径不同。
