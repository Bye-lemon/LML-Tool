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
