# 3.0.1 本地构建记录

日期：2026-09-10。

- 版本统一：package.json、package-lock.json、Cargo.toml、Cargo.lock、tauri.conf.json 均为 3.0.1；README 安装包名称同步更新。
- 包含前端一致性审计的全部修改，详见 ../audits/frontend-audit-2026-09-09.md。
- Windows Release 的 CLI 链接两次出现 core::slice::index::range 未解析符号；局部等价改写未解决，已撤回。Release 关闭跨模块 LTO，保留 opt-level=s 与 codegen-units=1，以解决当前 Rust 1.94 / MSVC 构建阻断。
- 版本更新后 typecheck 通过；工具管理 actions 模块 3 项 Rust 测试通过。前端完整回归见审计验证记录（177 文件，1016 passed，3 skipped）。
- 安装包为本地构建，不代表已执行安装或发布到远端。构建产物按现有 .gitignore 保存在 target 下，不提交二进制文件。

- 最终 Release 编译与 NSIS/MSI 打包成功；重新链接后安装器类型标记警告已消除。产物版本 3.0.1，大小及 SHA-256 见 release-3.0.1-artifacts.json。
