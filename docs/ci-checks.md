# 提交检查与 CI

本地提交检查提供快速反馈，GitHub CI 对提交后的完整仓库进行验收。两者使用同一套 ESLint 配置和 `rust-toolchain.toml` 固定的 Rust 1.94.0（包含 rustfmt、Clippy）。工作流从该文件安装工具链，不使用浮动的 stable。

## 本地检查

安装依赖后，Husky 的 pre-commit 执行 `npm run precommit:check`：

- 前端文件：检查 Git 暂存区内容的格式、ESLint 错误和警告，不自动修改暂存区或工作文件。
- 前端工具配置：检查完整前端；配置及相关源码有未暂存修改时阻止提交，避免检查对象与提交内容不同。
- Rust、资源、测试 fixture 或工具链配置：执行全量 Cargo 格式和 Clippy 检查；相关输入有未暂存修改时阻止提交。
- 仅文档修改：不执行全量代码检查。既有代码问题仍由 CI 检查。

API 或网页创建的提交不会执行本机 hook。hook 也不运行全部测试、构建或依赖审计，因此 hook 通过不能替代 CI 通过。

测试与覆盖率命令固定一个 Vitest worker，降低 Windows CI 上多个 jsdom/React 测试的资源争用。默认用例时限为 30 秒，测试内显式时限仍优先；这些测试验收功能行为，不把共享 runner 的执行耗时当作产品性能要求。全部断言和覆盖率检查保持启用。

## 完整验证

```powershell
npm ci
npm run ipc:check
npm run typecheck
npm run lint:ci
npm run format:check
npm run test:coverage
npm run build
npm audit --audit-level=high --registry=https://registry.npmjs.org
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --lib --tests -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --tests
cargo audit --file src-tauri/Cargo.lock
```

主分支合并门禁应要求 `Frontend checks (Windows)` 和 `Rust tests (Windows)` 均成功，并要求分支包含最新主分支。该要求在 GitHub 仓库设置中配置；文档或工作流文件本身不会启用分支保护。
