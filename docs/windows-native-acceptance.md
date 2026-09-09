# Windows 原生化统一验收记录

日期：2026-09-06。对象：当前工作区的 Tauri 2 + React 应用，版本 0.2.10。

用户已恢复统一验收、停止占用开发二进制的实例，并明确跳过本轮联网依赖审计。签名证书、更新公钥和 CI 签名凭据尚未配置。以下记录区分编译与测试、隔离浏览器检查、原生桌面交互及安装器静态检查；未执行项不计为通过。

## 已完成的检查

| 检查                             | 结果                                                                                                                                                                       | 证据                                                                                                                                                                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript / ESLint / Prettier   | 全库通过                                                                                                                                                                   | `output/acceptance-frontend-typecheck.log`、`acceptance-frontend-lint.log`、`acceptance-frontend-format.log`                                                                             |
| 前端完整测试及覆盖率             | 139 个文件全部通过，748 项通过、3 项环境可选跳过                                                                                                                           | `output/acceptance-frontend-coverage-final.log`                                                                                                                                          |
| Python 可选检查补跑              | 3 项通过；751 个原有前端用例均有通过证据                                                                                                                                   | `output/acceptance-frontend-python.log`                                                                                                                                                  |
| Rust 格式与 clippy               | `fmt --check`、`clippy --lib --tests -- -D warnings` 通过                                                                                                                  | `output/acceptance-rust-fmt.log`、`acceptance-rust-clippy.log`                                                                                                                           |
| Rust 完整本地测试                | 最后一次 `cargo test --offline --lib --tests`：184 项库测试及 4 项 CLI 集成测试通过，共 188 通过、3 项原有忽略、0 失败                                                     | `output/acceptance-rust-final-test.log`                                                                                                                                                  |
| 冷启动与 Snap 修复后的 Rust 检查 | 冷启动回归库测 184 通过；Snap 修复后 `fmt --check`、`clippy --lib --tests -- -D warnings` 通过                                                                             | `output/acceptance-rust-cold-start-test.log`、`acceptance-rust-snap-fmt.log`、`acceptance-rust-snap-clippy.log`                                                                          |
| 页面布局矩阵                     | 首页、通用设置、NLP 文本对比、PDF 页面；500/800/960px；明色/暗色/强制系统色，共 36 组无整页或主区横向溢出、无页面运行错误                                                  | `output/acceptance-ui/matrix.json`                                                                                                                                                       |
| 已载入 PDF 布局                  | 合成 PDF 的 9 个宽度/主题组合及键盘缩放、关闭通过                                                                                                                          | `output/acceptance-ui/`                                                                                                                                                                  |
| 键盘与焦点                       | 高对比焦点可见、跳到主内容、路由聚焦、强调色 Space 切换通过；设置抽屉连续 28 次 Tab 不离开模态层，Escape 返回触发按钮                                                      | `output/acceptance-ui/keyboard-result.log`                                                                                                                                               |
| Home 侧栏回归                    | 1280×600 和 1280×480，导航行从 18px 恢复为 40px，保持导航区滚动                                                                                                            | `output/acceptance-ui/sidebar-before.log`、`sidebar-after.log`，对应截图                                                                                                                 |
| 修复后的前端增量检查             | PDF 回归 2/2、相关文件 lint/format、全库 typecheck 通过；最终 build 通过，再验 PDF 和抽屉实际行为                                                                          | `output/acceptance-ui/README.md`、`build-after-ui-fixes.log`                                                                                                                             |
| 标题栏拖动修复的增量检查         | TitleBar 定向 lint/format、全库 typecheck 通过；重新构建前端通过，49.50 秒；未进行新 UI 交互                                                                               | `output/acceptance-titlebar-format.log`、`acceptance-titlebar-lint.log`、`acceptance-titlebar-typecheck.log`、`acceptance-titlebar-build.log`、`acceptance-titlebar-build-artifact.json` |
| 嵌入前端资源的 GUI               | 工作区独立 `tauri/custom-protocol` 调试 exe 构建并真实启动，前端无需开发服务器；这是后续 Snap／冷启动修复前的实机版本                                                      | `output/acceptance-rust-build-gui.log`、`acceptance-rust-gui-artifact.json`                                                                                                              |
| 最终 debug 桌面构建              | 包含 Snap、冷启动和标题栏拖动修复的 `tauri/custom-protocol` debug 构建通过，52.47 秒；当前前端构建快照匹配，已记录 TitleBar、dist、Rust 源文件及二进制哈希；原生交互待补验 | `output/acceptance-rust-final-build.log`、`acceptance-rust-final-gui-artifact.json`                                                                                                      |
| 最终 release 桌面构建            | 离线 release 首次构建 22 分 06 秒通过；嵌入最新前端后的增量构建 5 分 14 秒通过。PE 为 x64、子系统 2（Windows GUI），前端构建快照匹配；未运行该产物                         | `output/acceptance-rust-release-build.log`、`acceptance-rust-final-release-build.log`、`acceptance-rust-final-release-artifact.json`                                                     |
| 发布准备脚本                     | PowerShell 语法、WiX XML 解析通过；分支触发、版本不匹配、缺少公钥/私钥/证书 5 种拒绝路径通过                                                                               | `output/acceptance-release-config.log`                                                                                                                                                   |
| 安装器模板编译                   | NSIS 安装/卸载钩子编译通过、零警告；WiX 原生协议片段 `candle -arch x64` 编译通过                                                                                           | `output/acceptance-nsis-hooks.log`、`acceptance-wix-native.log`                                                                                                                          |
| 最终 debug 安装包链接            | 基于最终 debug 二进制重新生成 NSIS、MSI；源码和最新前端版本一致，exe 与两种安装包均为 `NotSigned`，已保存独立产物，未安装                                                  | `output/acceptance-bundle-final-debug.log`、`acceptance-bundle-final-debug-artifacts.json`                                                                                               |
| 最终 debug MSI 只读元数据检查    | 版本 0.2.10、中文 2052、整机安装；协议命令包含带引号程序路径、`--open-protocol` 及 URI；PDF 关联和打开参数存在                                                             | `output/acceptance-bundle-final-debug-msi-metadata.json`                                                                                                                                 |
| 最终 release 安装包链接          | 基于最终 release 二进制生成 NSIS、MSI；分别为 21,415,382 和 24,010,752 字节，exe 与两种安装包均为 `NotSigned`，已核对文件长度和 SHA256，未安装                             | `output/acceptance-bundle-final-release.log`、`acceptance-bundle-final-release-artifacts.json`                                                                                           |
| 最终 release MSI 只读元数据检查  | 版本 0.2.10、中文 2052、整机安装；HKLM 协议命令、PDF 关联及带引号打开参数均与配置一致                                                                                      | `output/acceptance-bundle-final-release-msi-metadata.json`                                                                                                                               |

覆盖率：语句/行 53.89%，分支 79.07%，函数 55.65%；详见 `coverage/lcov-report/index.html`。首次大并发覆盖率运行出现两个超时，未放宽断言或超时；降低至 2 个 workers 后，先定向复查，再完整重跑通过。

Rust 的 3 项忽略测试分别依赖 Hugging Face/hf-mirror 在线服务或 uv Transformers 运行时。本轮没有把这些未执行的外部依赖检查计为通过。

最终 debug／release 安装包的独立副本、文件名及验收边界见 [本次安装包产物入口](../output/final-native-bundles/README.md)。两个配置的 exe、NSIS 和 MSI 共 6 个文件均已核对实际长度、SHA256 与未签名状态。它们供本地审阅和后续安装验收，本轮未安装或发布。

## 原生桌面已取得的证据

以下交互使用工作区独立 GUI，不使用浏览器 IPC fixture。除注明 JSON 文件的只读采集外，交互结果来自本轮原生桌面交互观察，汇总于 `output/acceptance-native-observations.json`；这些观察没有独立保存的截图文件路径。

| 项目                | 已观察到的结果                                                                                     | 证据与边界                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 进程与 DPI          | HWND 属于工作区 `src-tauri/target/debug/lml-tool-desktop.exe`；`GetDpiForWindow` 返回 120，即 125% | `output/acceptance-native-properties.json`；仅证明当前单屏比例，不代表跨屏或其他 DPI 已测                     |
| DWM Mica 与明暗同步 | `SYSTEMBACKDROP_TYPE=2`；暗色属性从 1 切为明色 0，随后界面恢复暗色                                 | `output/acceptance-native-properties.json`、`acceptance-native-properties-light.json`，及本轮原生桌面交互观察 |
| 标题栏              | 右键可打开 Windows 系统菜单；最大化操作成功                                                        | 本轮原生桌面交互观察；Alt+Space 被本机全局启动器拦截，未计为应用通过                                          |
| Home 与窄窗口       | 原生窗口中 Home 选中行正常；缩窄后主内容可用                                                       | 本轮原生桌面交互观察；浏览器矩阵另提供精确尺寸和溢出检查                                                      |
| 通用设置与更新入口  | 真实设置页加载；未配置更新公钥时“检查更新”禁用                                                     | 本轮原生桌面交互观察；未实际下载或安装更新                                                                    |
| 热启动协议          | 已运行应用收到 `lml-tool://open/pdf-viewer` 后进入 PDF 页面                                        | 本轮原生桌面交互观察；未据此认定安装后的系统协议注册通过                                                      |
| 中文和空格 PDF 路径 | 真实单实例接收该路径并打开 PDF；正文注释显示 `Acceptance annotation`                               | 本轮原生桌面交互观察；未使用浏览器伪造磁盘路径                                                                |
| Snap 最大化命中区   | 光标下原生子窗口类为 `LmlNativeMaximizeTarget`，属于同一应用进程且可见                             | `output/acceptance-native-hit-target.json`；此次悬停未出现 Snap 面板，命中区存在不等同于 Snap 通过            |

原生交互后已恢复暗色；没有更改启动时最小化或关闭行为设置。测试产生的窄窗口正常几何仍被保存，未恢复到测试前尺寸。所属测试进程已停止；状态记录见 `output/acceptance-native-observations.json` 的 `restoration`。

## 本轮修复

- 侧栏导航项在高度不足时被 flex 压缩，Home 图标和文字遭裁切：固定导航子项的收缩行为，让导航容器承载滚动。
- PDF.js 当前版本使用 `contentsObj.str` / `titleObj.str`，旧字段读取会使有效注释显示无内容：兼容当前字段和旧结构，并补充回归。
- 窄窗口设置目录抽屉打开后焦点停留在背后的触发按钮：显式启用自动聚焦，补验焦点约束及 Escape 返回。
- 修复 4 处 Rust clippy 警告，保持现有 IPC 调用参数兼容；整理 Rust 模块顺序和一处测试格式。
- 手动发布工作流在分支上运行时可能把分支名当作发布标签：发布准备脚本要求现有版本标签且与应用版本匹配。
- NSIS 对超长 PATH 的读取失败可能使原 PATH 被覆盖：先验证注册表类型、UTF-16 字节长度和读取结果，拼接前检查完整长度，不能安全修改时保留原值并记录安装详情。
- NSIS 协议命令和带引号 PATH 的字符串引用产生 9 条编译警告：修正引用后零警告编译，协议命令保留程序路径与 URI 的完整双引号。
- 冷启动时，“启动时最小化”可能覆盖用户显式传入的协议或文件打开请求：已修复并通过新增库回归，待使用新 GUI 验证实际显示行为。
- 原生最大化子窗口存在但悬停未出现 Snap 面板：已调整处理，Rust 格式、clippy 和完整本地测试通过；待新二进制验证系统面板实际出现。
- 标题栏拖动区域改为 `data-tauri-drag-region="deep"`，覆盖内部标题文字；移除重复的 React 双击最大化处理，交由锁定的 Tauri 2.11.2 拖动脚本统一处理。最新前端已嵌入最终 debug 和 release 桌面构建，待确认符合用户要求的原生 UI 测试方式后，验证文字区域拖动及双击最大化／还原。

PATH 的长度与错误保护依据 [NSIS ReadRegStr](https://nsis.sourceforge.io/Reference/ReadRegStr)、[NSIS PATH Manipulation](https://nsis.sourceforge.io/Path_Manipulation) 和 [Microsoft RegQueryValueExW](https://learn.microsoft.com/en-us/windows/win32/api/winreg/nf-winreg-regqueryvalueexw)。本机编译器的 `NSIS_MAX_STRLEN` 为 1024；原值过长、读取失败或添加目录后超过容量时不覆盖原值。此项已完成代码路径审查与编译，尚未执行真实注册表写入验收。

## 尚未完成的验证

- **下一轮原生交互**：待新二进制验 Snap 悬停／Win+Z、显式协议与 PDF 冷启动覆盖最小化偏好，以及标题文字区域拖动、双击最大化／还原。用户要求不占用主桌面的画中画操作；目前没有获得改用前台测试的授权，原生 UI 操作继续暂停。当前 Windows Computer Use 没有可确认的画中画启用入口，不能将剩余工作描述为等待用户打开某个已知开关。
- **其他系统集成**：Alt+Space、拖动还原、托盘隐藏与恢复、任务栏进度、Jump List、原生通知点击、窗口状态重启恢复、跨显示器／跨 DPI、Windows 10 回退尚未取得完整通过证据。
- **系统辅助偏好**：实际 Windows 高对比主题、关闭透明度、节电、系统动效／滚动条设置及文字放大仍需实机补验。浏览器 `forced-colors` 和 IPC fixture 的结果仅覆盖前端布局与交互。
- **安装与更新生命周期**：尚未执行安装／卸载、系统关联注册与清理、PATH 实际写入、Authenticode 签名、签名升级、损坏更新签名及升级失败恢复。用户确认签名凭据未配置；本轮没有发布 Release 或改动系统文件关联。
- **明确跳过**：按用户要求，本轮不执行联网依赖审计；它不作为当前本地验收的阻塞项。

OpenAI 官方文档说明 Windows Computer Use 接管活动桌面的前台输入，不能在用户继续使用同一 Windows 会话时于后台操作；若需隔离，可在另行准备的 Windows 虚拟机中运行。官方将画中画预览描述为 macOS 的体验，当前插件公开 API 也没有模式切换方法。用户约束未更改前保持不占用主桌面，不能据此自动改用前台或认定隔离环境已就绪。参见 [Windows foreground use](https://learn.chatgpt.com/docs/computer-use) 和 [各操作系统的 Computer Use 运行方式](https://learn.chatgpt.com/use-cases/use-your-computer-with-codex)。

已测项目与剩余项目按上述边界记录。原生材质、窗口菜单、热启动和 PDF 的成功观察不能替代尚未完成的 Snap、安装升级及多屏验收。

## 2026-09-07 高优先级增量：最小验证

后续框架优化（可调分栏、统一计算任务、IPC契约、下载推送、分页、权限边界和诊断工具）的独立实施与定向检查，见 [框架优化实施记录](./framework-optimization-implementation.md)；同样不替代统一回归。

用户继续开发其他功能，本轮仅实现 [高优先级补充](./windows-native-followups.md) 并定向检查，不启动完整回归或重新打包。

- 定向测试共 6 个文件、16 项通过：分区键盘 3 项、工作草稿 5 项、标题栏 1 项、任务栏 1 项、文件导入 4 项、PDF 原生打开 2 项。草稿覆盖 opt-in、大小限制、恢复前快照保留、当前页面与共享输入保护、损坏记录、空会话和存储失败；标题栏检查文件名同步、过期清理与焦点状态。这些是 JSDOM/模拟原生接口测试，不代表实机交互验收。
- 本轮所改 TypeScript 文件定向 ESLint（零警告）通过，已格式化。
- 应用源代码类型检查通过（继承仓库 tsconfig，仅纳入 `src`）；不包含正在修改的其他功能测试文件。
- 全仓类型检查曾通过；后续复查被并行开发中的 `tests/ec2-page.test.tsx` 两处 `getByRole` 传入不支持的 `exact` 参数阻挡。未改动这些测试以免覆盖其他开发项。
- Rust 离线编译检查未通过：检查当时环境管理模块缺失 `transaction`，以及 `apply_project`、`validate_env_input` 引用未解析。该结果不作为新标题栏权限或整包构建通过的证据，待其他开发项完成后复验。
- 本轮没有操作主桌面，也没有进行画中画 UI 测试；沿用上面的隔离测试约束。联网依赖审计继续跳过，完整回归待用户确认统一执行。
