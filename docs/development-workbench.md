# 开发环境维护工作台

状态：当前版本已实现。目标是 Windows 本机环境排障与开发工具生命周期管理。

## 范围

- 环境诊断：以检测证据、命令实际命中路径及故障为中心；缺少可选工具不视为故障。
- 工具管理：Node/npm/pnpm、Python/pip/uv、Git/gh、Bun、Rust/rustup/Cargo、Go；识别安装实例与管理来源。
- 软件源与下载：读取来源、测试指定地址，预览单层配置变更，备份后写入并复核。
- 旧生态路由兼容跳转，不删除用户配置、不迁移或卸载用户已有工具。

## 执行原则

检测只执行固定的只读命令，固定工作目录，禁用工具自动下载；进程环境与 Windows 持久化环境不混称“当前生效”。管理操作通过后端生成的一次性、有时限的计划执行，展示目标版本、命令、影响范围和恢复边界。执行后重新验证，区分执行失败、已执行但待验证、验证通过。外部安装归属不明时不提供猜测式卸载。日志和诊断导出脱敏。

首版以 WinGet 提供普通工具安装，以已有 nvm/fnm、uv、rustup 提供对应版本管理；不自动引入多个竞争管理器。Go 使用官方安装渠道与原生工具链语义，不通过修改 GOROOT 伪装版本切换。Rust 的 MSVC 构建工具缺失只能在有证据时报告，rustc --version 成功不代表能够链接 Windows 程序。

## 验收

- 七个旧侧栏入口收敛成三个，Rust、Go 可以筛选、检测和进入安装计划。
- 检测失败、未找到、仅发现路径、已验证可运行分别显示；多安装本身不自动判为冲突。
- npm 项目配置优先级与工作目录一致，Corepack 的存在不等于已启用。
- 变更预览不可用替换参数绕过；过期、重复提交和状态变化均拒绝。
- 安装日志、退出状态及验证证据可查看；路由切换不使后台任务丢失。
- 配置恢复检查后续变更，不能静默覆盖用户新配置。
- 类型、定向交互测试、Rust 单元测试、构建与浏览器布局验证。

## 首版边界与验证方式

- PATH 提供只读证据与处理建议，不自动删除、追加或重排条目。
- Rust 验证工具链记录和版本命令，不将其当作 MSVC 链接或项目编译通过；Go 不提供伪造 GOROOT 的版本切换。
- 管理器不同，支持的操作不同：WinGet 安装/更新/移除，fnm/nvm 管理 Node 版本，uv 管理 Python，rustup 管理 Rust 工具链。npm、pip、Cargo 随对应运行时管理。
- 只有 npm、Go 的源地址经过对应工具查询，其余来源明确标注读取或推断；父目录继承、包级覆盖和专用代理没有完整模拟。
- 验证涵盖 TypeScript、IPC 生成一致性、页面交互、Rust 单元测试、生产构建和独立浏览器布局。Windows 只读扫描在测试进程环境运行，不能等同于用户所有终端的环境。
- 本轮不执行真实安装、卸载、切换或用户换源。因此 WinGet 安装器、管理员授权及各管理器的实际生命周期仍需要在隔离 Windows 环境中做发布前验收。
- 浏览器布局夹具：`tests/smoke/development-workbench.html`，通过 `LML_WORKBENCH_SCAN_OUTPUT` 指定输出后显式运行忽略的 `local_environment_scan_smoke` 测试生成检测快照；夹具不进入生产应用。

## 软件源预设

2026-09-08 增加内置预设。参考 [chsrc](https://github.com/RubyMetric/chsrc) 按目标列出可用源、指定源与自定义 URL 的组织方式；使用本项目的目录数据与已有预览/备份后端，不要求安装 chsrc，也不执行其换源脚本。

| 目标        | 预设                                           |
| ----------- | ---------------------------------------------- |
| npm、Bun    | npm 官方、npmmirror                            |
| pip、uv     | PyPI 官方、清华 TUNA、中科大 USTC              |
| Rust 工具链 | Rust 官方、RsProxy、清华 TUNA                  |
| Cargo       | crates.io 官方、RsProxy、中科大 USTC（Sparse） |
| Go          | Go 官方、Goproxy.cn（保留 direct 回退）        |

- 目录位于 `src/lib/development-source-presets.ts`，区分配置地址、测试地址、维护方说明和适用条件。所有 7 个目标均保留自定义输入。
- 选择只更新草稿；测试与应用仍需显式操作。修改预设地址后转为自定义。与扫描读取值匹配只说明地址相同，不表示下载或安装验证通过。
- Cargo 预设通过用户配置文件的 source replacement 应用；Rust 工具链预设仅设置分发地址，不包含 rustup 自更新地址。
- 预设随应用版本更新。维护时对照镜像站官方文档核对地址与协议，更新核对日期，并运行目录与页面交互测试；不从远程下载并执行换源代码。
- 测试读取小型服务端点的响应，不提供带宽排行或自动选最快源；资料核对日期不等同于在线健康检查日期。

地址依据：[npmmirror](https://npmmirror.com/)、[TUNA PyPI](https://mirrors.tuna.tsinghua.edu.cn/help/pypi/)、[USTC PyPI](https://mirrors.ustc.edu.cn/help/pypi.html)、[TUNA Rustup](https://mirrors.tuna.tsinghua.edu.cn/help/rustup/)、[RsProxy](https://rsproxy.cn/)、[USTC Crates](https://mirrors.ustc.edu.cn/help/crates.io-index.html)、[Goproxy.cn](https://goproxy.cn/)。

## 诊断与管理的紧凑布局

- 环境诊断分为“工具状态 / 需要处理 / 运行时证据 / PATH”四个 Tab；问题数量在 Tab 上直接显示，筛选不将未安装工具视为通过。工具卡片、证据和 PATH 在各自区域滚动。
- 工具管理左侧为可滚动工具列表，右侧先展示所选管理器的已安装版本，按需查询可用版本并合并去重。先选择版本，再选择操作，最后预览命令与影响范围；不自动选择操作。版本表独立滚动，手动输入折叠展示；版本原始输出、实例检测证据、管理器安装记录和运行时证据通过紧凑按钮打开只读模态框。安装实例与检测证据、操作记录使用弹窗；运行中的操作在页面直接提示。
- 已安装版本只使用同一管理器的成功检测记录；Rust 保留完整工具链名称，默认或活动工具链不能移除。WinGet 在选中管理器后自动按精确包 ID、winget 软件源与所选 user/machine 作用域查询安装记录。成功解析时展示“WinGet 已登记”；未找到、格式无法识别和查询失败分别显示，并提供重新核验和原始输出弹窗。核验确认可管理的安装记录，不证明最初安装方式。作用域切换、刷新检测和管理操作完成会重新核验；更新/卸载需要成功核验，预览和执行前再次复核。卸载只匹配已安装版本列，不接受可更新版本列；执行后按同一包与作用域复查。Python 列表只解析当前操作支持的普通 Windows CPython 版本，其他输出保留供检查。切换管理器会清空选择，查询不触发安装。
- 旧 `/toolchains/node` 等地址跳转到当前工具管理页面。旧设置页“镜像”入口也跳转至软件源与下载，不再呈现另一套镜像编辑器。

## 自定义镜像库与紧凑布局

- “我的镜像”按 npm、Bun、pip、uv、Rust 工具链、Cargo、Go 分别保存名称、配置地址、可选测试地址和备注。公司内部 HTTP(S) 地址可保存，保存不发起网络访问。
- 数据保存在 `%USERPROFILE%\.lml-tool\config.toml` 的 `[development_sources]` 段，重启后仍可使用；最多 200 条。名称按工具去重，文件损坏时显示错误并拒绝覆盖。编辑和删除检查记录版本，避免覆盖其他窗口的修改。
- 新增、编辑使用弹窗；删除先显示记录与影响范围，确认后只删除预设。选择和保存只填入草稿，工具配置仍通过“预览变更 → 确认应用”写入并备份。
- 主页面采用左侧工具列表、右侧“内置预设 / 我的镜像”Tab。配置来源、连接测试、备份恢复独立弹窗，镜像长列表内部滚动；较小窗口允许正常页面滚动。
- 自定义测试地址独立填写，未设置时不会自动访问镜像或官方服务。需要认证的内网镜像可保存无凭据地址；本页面不存储认证凭据。

## 架构参考

- https://github.com/marticliment/UniGetUI
- https://github.com/Schniz/fnm
- https://github.com/coreybutler/nvm-windows
- https://docs.astral.sh/uv/concepts/python-versions/
- https://rust-lang.github.io/rustup/basics.html
- https://go.dev/doc/toolchain
- https://docs.npmjs.com/cli/v11/configuring-npm/npmrc/

WinGet 安装记录语义参考 [Microsoft Learn：list 命令](https://learn.microsoft.com/en-us/windows/package-manager/winget/list)：列表也包含通过其他方式安装的应用。
