# Windows 安装与更新

## 发布渠道

下载入口与安装包状态见 [README：开始使用](../README.md#开始使用)。源码版本以 `package.json` 为准，最新已发布版本以 GitHub Releases 为准。本地验收包、源码标签和失败的 Release 工作流都不构成公开发布。

`Bye-lemon/lml-tookits` 的 [Release 工作流](../.github/workflows/release.yml) 在推送版本标签后校验该提交已通过 CI，构建 NSIS/MSI 并上传到草稿 Release（`releaseDraft: true`）。审核安装、升级和卸载结果后再发布草稿，发布前不会进入 `releases/latest` 更新通道。

发布必须使用与应用版本一致的标签，格式为 `v<应用版本>`。标签存在不表示发布成功。手动运行工作流也需选择对应标签；分支触发、版本不匹配、标签提交未通过 CI 或缺少签名配置会在构建发布产物前明确失败。

## 版本升级与标签

根目录 [bumpp 配置](../bump.config.ts) 把版本号同步到 `package.json`、`package-lock.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 和 `src-tauri/Cargo.lock`。`bumpp` 固定为开发依赖，只创建版本提交，不创建标签，也不推送。

先确保工作区干净并同步 `master`，再从它建立发布分支，例如 `release/v3.2.1`。在仓库根目录按升级幅度运行 `npm run bump -- patch`，或传入确切版本号 `npm run bump -- 3.2.1`。确认后 bumpp 生成提交信息为 `chore(release): 发布 <版本>` 的提交；核对 diff 并完成相应验证后，推送发布分支并手动创建合入 `master` 的 PR。

PR 合并并且合并提交在 `master` 上的 CI 通过后，再在该提交上创建与版本一致的附注标签并推送：

```powershell
git switch master
git pull --ff-only
git tag -a v3.2.1 -m "lml-tool 3.2.1"
git push origin v3.2.1
```

推送 `v*` 标签会触发 Release 工作流。不要在 PR 合并前打标签，因为升级提交不是合并提交，提前发布的标签不会指向 `master` 的合并结果。

工作流的 Release 说明模板使用 `lml-tool_*_x64-setup.exe` 和 `lml-tool_*_x64.msi`。GitHub 会把非 ASCII 的产品名从资产文件名里清掉（产品名是「英平的工具箱」），所以工作流用 `releaseAssetNamePattern` 固定 ASCII 前缀 `lml-tool`；安装后的显示名、快捷方式与窗口标题仍是中文。已发布 `v0.2.9` 的附件同样使用 `lml-tool_0.2.9_*`。

仓库 `tauri.conf.json` 的更新公钥留空，普通开发构建只提供发布页下载入口。

**当前暂未配置签名凭据，发布流程直接构建未签名安装包**：不注入 Authenticode 证书，也不生成 Tauri 更新签名与 `latest.json`。因此安装时可能出现 Windows SmartScreen「未知发布者」提示，应用内自动更新暂不可用。签名流程代码保留在 `scripts/prepare-windows-release.ps1`，等凭据就绪后再接回工作流。

签名恢复时使用以下配置。签名构建通过临时配置注入公开验证密钥，私钥只进入 CI Secret；不要把私钥、证书或密码放入仓库。Windows 代码签名与 Tauri 更新签名是两套不同用途的凭据。

| GitHub 配置                          | 类型                | 用途                                        |
| ------------------------------------ | ------------------- | ------------------------------------------- |
| `LML_UPDATER_PUBLIC_KEY`             | Repository variable | Tauri 更新验证公钥，写入安装包              |
| `TAURI_SIGNING_PRIVATE_KEY`          | Secret              | 对更新安装包签名                            |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret，可选        | 更新私钥密码                                |
| `WINDOWS_CERTIFICATE_BASE64`         | Secret              | 含私钥的 Authenticode PFX 证书，Base64 编码 |
| `WINDOWS_CERTIFICATE_PASSWORD`       | Secret              | PFX 证书密码                                |

证书若由云签名服务或硬件令牌管理，应把签名准备步骤替换为对应服务。`scripts/prepare-windows-release.ps1` 检查版本与标签一致性、必要凭据和证书有效期，不输出秘密。缺少配置会让发布明确失败，普通本地构建仍可使用。

## 安装显示名称

安装后的产品名、开始菜单及桌面快捷方式统一使用「英平的工具箱」。主程序文件名、CLI 命令、应用 identifier 和配置目录继续使用稳定的技术标识；MSI upgradeCode 固定为原有值，避免因产品名变更而产生新的升级身份。PDF ProgId 也保持 `lml-tool.pdf`。

旧版 NSIS 使用产品名作为卸载注册项键；从显示名为 `lml-tool` 的旧包迁移时，请先通过 Windows 设置卸载旧应用，再安装中文名的新包。用户配置目录会保留。

## 应用内更新

通用设置提供检查版本、查看说明、下载并安装入口。用户确认安装前会看到退出重启及保存工作提示；运行时只接受先前检查到的确切版本。下载进度同步任务栏，官方 Tauri updater 负责签名验证，失败会保留当前版本并显示错误，允许重试。当前流程不会自动安装，也不会绕过签名校验。

更新安装器采用 passive 模式，成功后重新启动应用。配置保存在用户目录 `.lml-tool` 中，更新和卸载不会主动删除该目录。发布前仍需用旧版安装包实际验证升级与失败恢复。

## Explorer 和深链接

- 安装包声明 PDF Viewer 关联，可从 Explorer 的“打开方式”进入；应用只读取传入的单个 PDF，并复用 PDF 路径授权与 64 MB 限制。
- `lml-tool://open/pdf-viewer`、`lml-tool://open/settings/general` 等协议只接受已知工具下的内部路由。安装器使用固定 `--open-protocol` 入口，冷启动与单实例回调共用严格解析；协议模式只接受一个完整 URI，拒绝额外参数，并在任何辅助命令执行前完成分流。旧版直接传入单个 URI 的注册方式在升级期间继续兼容。URI 不承载命令、外部 URL 或文件读取参数。
- 冷启动与单实例再次唤起均支持；第二次打开会还原最小化窗口。原生通知使用该协议定位工具。
- NSIS 为当前用户注册协议；MSI 按其 perMachine 安装范围在 HKLM 注册，供其他用户使用。卸载清理各自注册的入口。NSIS 在通过关闭运行中应用的确认之后才执行集成清理，删除协议前核对命令仍指向当前安装目录；取消卸载不会提前移除协议、PATH 或 CLI 入口。
- NSIS 修改用户 PATH 前检查原值类型、完整长度和读取结果；超过安装器容量或无法安全读取时保留原值，在安装详情中提示手动维护 CLI 路径。添加目录前也检查拼接后长度，避免覆盖或截断其他 PATH 条目。
- PDF 通过本地路径打开后显示“在文件夹中显示”；HTML5 文件导入不会伪造磁盘路径。连续打开时以最后一次选择为准，较早的磁盘读取或解析完成后不能覆盖新文档；关闭或离开页面会使未完成的加载失效。

## 最后统一验收

当前未配置签名凭据，因此正式签名、在线签名升级及 Release 发布不在本地验收范围内。本地只验证编译、安装器链接和安装/升级/卸载生命周期；构建成功不等于发布。

本地可使用仓库中的空公钥配置验证完整编译与安装器链接。先在仓库根目录构建前端，再嵌入资源并生成未签名安装包：

```powershell
npm run build
cargo build --offline --release --manifest-path src-tauri/Cargo.toml --bin lml-tool-desktop --features tauri/custom-protocol
node node_modules/@tauri-apps/cli/tauri.js bundle --no-sign --ci --bundles nsis,msi --features tauri/custom-protocol
```

调试验收可将 Cargo 命令的 `--release` 去掉，并为 `bundle` 增加 `--debug`。链接和打包前应关闭相应工作区测试程序，以免 exe 被占用。产物分别位于 `src-tauri/target/release/bundle` 或 `src-tauri/target/debug/bundle`；二进制哈希及实际签名状态应随本次构建记录。

上述命令只生成本地文件，不执行安装或发布。安装器能够生成不等于安装、卸载及升级生命周期通过；普通空公钥构建也不能用于验收签名更新。正式发布继续使用前述带凭据检查的 CI 流程。

## 智能输入法与构建

智能输入法直接调用 DeepSeek API：转写使用 `/v1/tools/asr`，可选整理使用 `/chat/completions`；不再编译 Whisper、bindgen 或本地语音模型，也不需要安装 mmx-cli。语音功能复用「设置 → AI 与集成 → 模型服务」的接口地址、API Key 与模型，运行时需要联网；它不影响普通应用编译。

本地未签名 MSI：`node node_modules/@tauri-apps/cli/tauri.js build --bundles msi --no-sign --ci`，等价命令为 `npm run tauri:build:msi`。
