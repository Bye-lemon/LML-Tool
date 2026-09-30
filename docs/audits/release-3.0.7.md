# 3.0.7 本地 MSI 构建记录

日期：2026-09-30（Asia/Shanghai）。版本从 3.0.6 递增至 3.0.7，package.json、package-lock.json 根包、Cargo.toml、Cargo.lock 本应用包及 tauri.conf.json 已同步。

## 构建与产物

- 前端 production build 成功，4049 个模块；保留两条既有 OpenCV 混合导入提示。
- Rust release 编译成功，耗时约 8 分 30 秒；桌面主程序与 CLI 文件版本均为 3.0.7。
- 初次打包受 WiX 缓存访问权限和直连下载超时影响；通过已授权的提升权限及用户提供的代理重新执行 bundle，MSI 链接成功，复用已有发布程序。
- MSI：`src-tauri/target/release/bundle/msi/英平的工具箱_3.0.7_x64_zh-CN.msi`。
- 大小：46,239,744 bytes。
- SHA-256：`b00fe950e41eb55d0bf1b0afc63edb69109636ff7f5d3f6180e01643fac39bdd`。
- Windows Installer COM 只读核对：ProductVersion=3.0.7，ProductName=英平的工具箱，ProductLanguage=2052；UpgradeCode 与配置一致；包内含桌面主程序、CLI 和声明的许可证资源。
- 二次 bundle 提示原始类型标记缺失；初次 build 已将 UNK 标记改为 MSI。当前程序中 MSI 标记存在、UNK 标记不存在，符合已解析的 tauri-utils 2.9.3 实现。此检查不等同更新运行验收。

文件清单、哈希、签名状态及构建命令见 [产物记录](release-3.0.7-artifacts.json)。本地 MSI、桌面程序与 CLI 均为未签名产物。

## 提交范围与验收边界

按用户要求提交当前全部未被 Git 忽略的工作区内容，包含原有修改、新增文件、已删除文件记录及本地 `.test-temp` 预览文件。MSI、target、dist、output 和日志继续遵循现有忽略规则。

本记录证明编译、链接和只读产物检查完成；没有执行安装、卸载、升级或签名更新验收。版本标签计划为 `v3.0.7`，分支为 `master`，远端为 `origin`。推送结果以最终 Git 远端引用核对为准。
