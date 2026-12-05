# 框架维护与性能基线

## CI 与构建

前端和 Rust 使用两个独立 Windows CI job。前端先检查类型、Lint 和格式，再运行一次带覆盖率的测试及构建；不再额外重复 `npm test`。现有 NPM / Cargo 审计策略保留，日常本地最小验证不主动运行联网审计。

开发配置仍关闭调试信息，保留 Windows PDB 链接限制的规避。新增 `diagnostic` profile 继承 release 的优化和 panic 策略，保留应用行号符号、关闭依赖调试信息：

```powershell
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --profile diagnostic --bin lml-tool-desktop
```

输出在 `src-tauri/target/diagnostic`（自定义 Cargo target-dir 时以实际目录为准）。排查崩溃时保留同次构建的 EXE、DLL、PDB、源码提交编号，符号不随普通发布包上传。该配置没有绕过 Windows 链接器容量限制；若仍失败，应继续降低依赖/代码生成体积。诊断产物与日常 release 分开存放。

## 可复现的性能采样

`scripts/measure-desktop-performance.ps1` 支持只读附加到已有进程，或由操作者明确启动指定 EXE。脚本不修改窗口配置、不清缓存、不关闭或终止应用，不运行网络请求。附加模式适合在用户自行操作窗口时记录任务前后资源：

```powershell
# 使用任务管理器“详细信息”中的实际 PID。
./scripts/measure-desktop-performance.ps1 -ProcessId 1234 -Scenario 'embedding-10000-rows' -DurationSeconds 120
# 确认现有应用已自行退出后，单独测量启动；单实例转发会使样本无效。
./scripts/measure-desktop-performance.ps1 -ExecutablePath './src-tauri/target/release/lml-tool-desktop.exe' -Scenario 'startup-warm' -DurationSeconds 30
```

JSON 包含 EXE SHA-256、系统版本、CPU 逻辑核数、进程树私有内存/工作集采样、存活进程 CPU 时间及首次观察到窗口的耗时。**首次窗口出现不是可交互时间**；采样峰值可能漏掉短暂峰值，共享页可能在工作集中重复计数，子进程退出后 CPU 总值可能下降。启动时按平台约定使用隐藏启动标志，应用自身可能显示主窗口；此模式仍需在允许 UI 运行的环境执行。附加模式不代表启动测试。

若系统限制 CIM 进程树读取，脚本会警告并将 `descendantSamplingAvailable` 设为 `false`，只采样已知且可读取的进程。这类报告不能作为应用总内存基线；应在具有进程树只读权限的本地终端重新测量。报告输出使用新文件，不覆盖已有报告。

基线流程：固定 EXE 哈希、数据文件哈希、任务参数、窗口尺寸、Windows 缩放、硬件、电源模式与其他运行任务；分别记录空闲 30 秒、典型任务全过程、大数据任务全过程。记录用户操作开始/结束及成功/失败状态，不将采样持续时间冒充任务耗时。每种场景至少五次，报告中位数和范围。重启后的首次启动单列为冷启动，其他列为热启动；本工具不强制清缓存。

当前交付的是采样工具，**尚无实测基线或性能提升百分比**。待统一验收时补充交互就绪时间和场景任务起止标记，并将测量值与任务诊断记录对应；没有可重复数据前不设自动阻断阈值。

## Rust 与 TypeScript 数据契约

发布构建使用 `panic = "unwind"`，使统一任务边界的异常捕获在发布版也生效；原来的 `abort` 会直接结束进程。它不保证任意线程或 FFI 异常可恢复，体积差异留待固定版本构建比较。诊断 profile 继承该设置。

`npm run ipc:generate` 从白名单中的 Rust DTO 生成 `src/lib/generated/ipc-types.ts`；`npm run ipc:check` 比较当前 Rust 定义与已提交产物，CI 在前端类型检查前运行。修改 DTO 后先生成、审阅序列化字段变化，再调整调用者。`Option<T>` 对应必有字段但值可为 `null`，不是可选字段。

生成器刻意只覆盖文件顶层的简单 struct、无负载 enum、已知标量/DTO、单层 Option 和 `serde(rename_all = "camelCase" | "snake_case")`。未知属性、字段级 serde、自定义类型、泛型或复杂枚举会报错，不猜测兼容性。新增契约需要先扩展受测语法，或改用完整 Rust 类型生成方案；不要跳过 CI 检查。Rust 整数在 JSON/JS 中以 number 接收，任务编号、计数及时间戳须保持在 `Number.MAX_SAFE_INTEGER` 内；未来大整数协议应显式采用字符串。

这是一项编译阶段的契约检查，不代替 Rust 输入验证或运行时数据校验。当前白名单覆盖任务状态、结构化任务错误和两类模型下载进度，其他既有接口按模块逐步纳入。

## UI SDK 与行为层更新

仓库内 `src/components/ui` 是应用维护的 Fluent 适配层，行为、ARIA、焦点与键盘由 `@ui-sdk/react` 提供。`@ui-sdk/react` 与 `@ui-sdk/core` 锁定同一精确 beta 版本（当前 `0.1.0-beta.24`），不使用 `^`，不随 `npm update` 自动升级。升级以单个包版本为单位：先读 `node_modules/@ui-sdk/react/docs/llms.txt` 与受影响组件的 `docs/components/<name>.md`，在临时参考目录比较 API、`render` 合并、`data-*` 状态、top layer 行为和依赖，再在适配层合并差异；不要对现有目录批量覆盖。参考版本、变更原因与本地偏差写入 PR。

必须保留 Windows 明/暗/高对比语义色、减少动画设置、焦点可见性、键盘操作、已有 `press-feedback` 和中文可访问名称。文件导入继续复用 `FileDropzone` 的格式校验与原生路径授权；表单继续兼容 React Hook Form/Zod，不能因更新字段外观而丢失错误关联或忙碌状态。不引入 `@ui-sdk/core/web.css`，视觉仍由 Tailwind 与 `windows-theme.css` 提供。

Beta 升级门槛：升级 PR 必须附上游版本与变更摘要、受影响组件的契约测试（ARIA、焦点、键盘、top layer）、浅/深/高对比度与窄窗走查、bundle 净增记录和单适配器回滚点；`npm run typecheck`、相关 Vitest 与 `npm run build` 通过。任一核心交互回归就回退该版本，不在业务页面加兼容分支；无法兼容时按 Apache-2.0 打补丁或回退单个适配器。

新增组件先采用统一包装层，业务页面不复制 SDK parts 或第三方控件实现。Radix/shadcn 与 `components.json` 已在本轮迁移清退；新增代码禁止引入第二套通用控件或默认视觉。Resizable 等交互组件记录持久化键、尺寸下限、键盘步长、重置行为及窄窗回退；右键菜单保留文本输入原生编辑操作。只测试修改涉及的交互，完整跨主题、缩放、键盘和桌面回归纳入统一验收。
