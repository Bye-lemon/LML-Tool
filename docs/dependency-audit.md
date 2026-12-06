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
| lru   | 0.16.4 | RUSTSEC-2026-0253 | `src-tauri/vendor/lru/LML-PATCH.md`，回填 pop panic 安全修复       |

移除条件写在 `LML-PATCH.md`：Tantivy 接受 lru >= 0.18.2 之后删除补丁与 ignore。忽略项带到期复核日期，到期后重新评估。

## 升级步骤

1. npm：优先 `npm update <pkg> --registry=https://registry.npmjs.org`（保持 semver 范围）；需要跨大版本时用 `npm install <pkg>@<version>` 并更新 package.json。
2. Rust：`cargo update -p <crate> --precise <version>`；主版本升级单独提交。
3. 每次升级必须跑：`npm run typecheck`、`npm run lint:ci`、`npm run lint:compiler`、`npm run format:check`、`npm test`、`npm run build`、`cargo check`、`cargo clippy --lib --tests -- -D warnings`、`cargo test --lib`。
4. Rust 依赖变更后按仓库约定打一次 MSI：`npx tauri build --bundles msi`。

## 当前忽略项（2027-06-30 复核）

- `RUSTSEC-2026-0253`（lru 0.16.4）：已回填 pop panic 修复，Tantivy 仍要求 0.16。

忽略同时写在 `.cargo/audit.toml`（cargo-audit）与 `.github/dependabot.yml`（Dependabot cargo）。到期后重新评估；Tantivy 接受 lru >= 0.18.2 时删除 vendor 补丁与两处 ignore。

glib 不再需要补丁：Tauri 2.13 的 GTK 0.19 绑定使用 glib 0.22，VariantStrIter 的不健全性已在上游修复（RUSTSEC-2024-0429 不再命中），`src-tauri/vendor/glib` 与对应 ignore 已删除。

## 本轮处理进度

| 阶段            | 结果                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| P0 npm 生产依赖 | `npm audit --omit=dev` 6 → 0（zod 4.6.7、react-router-dom 7.18.7）                                              |
| P1 npm 开发依赖 | 全量 `npm audit` 29 → 0（vite 8.4.1、vitest 5.1.2、typescript-eslint 8.74.0、cross-spawn 7.1.2、undici 7.30.5） |
| P2 Rust 补丁级  | OSV 真实告警 47 → 13（rustls 组、tokio、url、cookie、ctutils、zstd 组、quinn、rustix）                          |
| P3 zip          | 2.4.2 → 9.0.5（write API 兼容，无源码改动），单独提交 1cf30c4                                                   |
| P3 rusqlite     | 0.32.1 → 0.41.1 / libsqlite3-sys 0.30.1 → 0.39.1，usize/u64 读写改 i64 显式转换，单独提交 1a76faf               |
| P3 lru/glib     | lru 保留 vendor 补丁与 ignore；glib 随 Tauri 2.13 升级到 0.22 后删除 vendor 补丁与 ignore                      |
| P4 守卫         | `.github/dependabot.yml` 每周分组；CI 已有 npm audit 与 cargo audit 步骤                                        |

## 剩余待办

- 最终 OSV 扫描：真实告警 47 → 1，只剩已回填补丁的 lru（即上方 ignore 项），其余依赖清零。
- 复测：`cargo test --lib` 559 通过、3 个 `ReplaceFileW` 用例在受限会话因 `0x80070005` 失败（工作区 TEMP 复跑同样失败，CI 的 GitHub Windows runner 不受影响）；npm 侧 313 文件 1839 通过。
- MSI 打包：release 构建成功（`src-tauri/target/release/lml-tool-desktop.exe`），但 `light.exe` 在受限会话报 `LGHT0001：客户端没有所需的特权`（创建带 ACL 临时目录失败）。按仓库约定需一次完全访问后执行 `npx tauri build --bundles msi`；本次会话审批不可用，未产出包含本次升级的安装包。
- 审计数字以本地命令为准：GitHub Dependabot 的计数按「告警 × 清单」合并 GHSA/RUSTSEC，与本地清单口径不同。

## 未维护依赖清单（unmaintained，非 CVE）

OSV 扫描会把 RustSec 的 “unmaintained” 信息类也列出来。它们没有已知可利用路径，但意味着将来出问题上游不会修；按“能否移除”分类登记。

| crate                                   | 引入方                                                    | 参与 Windows 构建 | 结论 / 条件                                                                                                                                      |
| --------------------------------------- | --------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| chrono 0.4.45                           | 直接依赖 + hf-xet / xet-\*                                | 是                | 复查 xet-\* 1.8.1 仍要求 chrono ^0.4：迁移本项目 36 处调用到 time 也无法移除该 crate，advisory 不会消失；等 xet 上游迁移后再做，暂不安排代码迁移 |
| chrono-tz / chrono-tz-build 0.9.0       | tokei 的 build-dependency（tera）                         | 是（构建期）      | tokei 15.0.0 仍使用 tera；等 tokei 上游调整                                                                                                      |
| humantime 2.4.0                         | xet-runtime（hf-xet）                                     | 是                | 复查 hf-xet 1.8.1 的 xet-runtime 仍要求 humantime ^2.1：升级不解决；hf-xet 仍固定 1.6.0（传输协议/API），等上游                                  |
| paste 1.0.15                            | tokenizers（nalgebra 0.35 已改 simba 0.10，不再用 paste） | 是                | 阻塞在 tokenizers：稳定版 0.22.2 仍依赖 paste，1.0 仅有 RC；等 tokenizers 稳定版                                                                 |
| pin-utils 0.1.0                         | aws-smithy-http                                           | 是                | aws-smithy-http 0.64.3 已不再直接依赖 pin-utils；需整条 AWS SDK 升级（EC2 SDK 1.x 新版）才可能移除，成本高，暂缓                                 |
| term_size 0.3.2                         | tokei                                                     | 是（构建期）      | 复查 tokei 15.0.0 仍依赖 tera/term_size，且新增 serde_yaml 0.9（会重新引入 unsafe-libyaml）；明确保持 tokei 14.0.0 不升级                        |
| proc-macro-error 1.0.4                  | 仅 Cargo.lock，不在构建图                                 | 否                | 无需处理，升级相关 crate 后自然消失                                                                                                              |
| zbus_names / zvariant / zvariant_derive | keyring 的 Linux secret-service 后端                      | 否                | 仅 Linux 目标，Windows 构建不编译                                                                                                                |
| unsafe-libyaml 0.2.11                   | serde_yaml 0.9                                            | 是                | **已解决**：YAML 处理迁移到维护中的 serde_norway（内部为 unsafe-libyaml-norway），不再命中该 advisory                                            |

复核时跑 `node .cache/osv-cargo.mjs` 或 `cargo audit`；当前剩余 unmaintained 10 条（unsafe-libyaml 已通过 serde_norway 移除，glib 已随 Tauri 2.13 升级离开清单）。

## 供应链守卫

- GitHub Actions 全部固定到 commit SHA（保留版本注释），`.github/dependabot.yml` 增加 `github-actions` 生态，每周分组更新。
- `SECURITY.md` 改为真实策略：私有漏洞报告入口、响应时限、范围与依赖安全说明。
- 私有仓库无法启用 GitHub 原生 secret scanning / push protection（需要 GHAS），CI 增加 gitleaks 全历史扫描任务。
- npm 11 的 allowScripts 显式批准 `onnxruntime-node` 与 `protobufjs` 的 postinstall；这两个包升级后需要重新批准，否则脚本会被跳过。

## Dependabot PR 处理（2026-12-06）

- 已合并：gitleaks-action 3.0.0、tauri-action 1.0.0、zstd 0.14.5、object 0.41.0、jieba-rs 0.11.0、tokenizers 0.23.2、cargo-patch 组（11 项）、npm minor/patch 组（45 项）、jsdom 31、@babel/core 8、@testing-library/jest-dom 8。
- 关闭未合并：eslint 10（PR #27）。`npm ci` 报 ERESOLVE，eslint-plugin-jsx-a11y 等仍声明 eslint ^9 peer；等插件支持 eslint 10 后重新开启，已记入 TODO4Human。
- 第二批 6 个后续 PR 也全部合并：rusqlite 0.43、dirs 7、nalgebra 0.35、argon2 0.6、npm 小版本组（prettier 3.10.2），以及 rand 0.10（同步迁移 `thread_rng`→`rng`、`fill_bytes`→`RngExt::fill`、`gen_range`→`random_range`）。
- `@tanstack/react-virtual` 固定 `3.14.3`：3.14.31 在 jsdom 下会让虚拟化导航列表渲染后清空可见区间（`tests/nav-page.test.tsx` 回归），已在 dependabot 忽略该版本，3.15 发布后重新评估。
- 合并后 Tauri 升到 2.13，Linux 侧 GTK/GLib 同步到 0.19/0.22，因此删除 glib vendor 补丁与 ignore；当前 vendored 补丁只剩 lru。
