# 依赖迁移与开发约定

本文记录 2026-09 的依赖迁移及当前采用的开发方式。解析版本以 `package-lock.json`、`src-tauri/Cargo.lock` 为准。

当前技术选型、状态职责与存量差异见 [工程统一规范](engineering-standards.md)；本文保留迁移过程和历史验证记录。

| 依赖                          | 本轮版本                            | 影响范围                             |
| ----------------------------- | ----------------------------------- | ------------------------------------ |
| Tauri                         | Rust 2.12.0、API 2.12.0、CLI 2.12.0 | Windows 宿主、IPC、构建              |
| Vite / React 插件             | 8.3.1 / 6.1.1                       | Rolldown 打包、Oxc JSX、HMR          |
| Vitest / coverage-v8          | 5.0.2 / 5.0.2                       | 单元与组件回归、覆盖率               |
| TypeScript                    | 6.0.3                               | 类型检查与编译配置                   |
| React / React DOM             | 19.3.0 / 19.3.0                     | 组件运行时与 JSX                     |
| React Compiler / Hooks ESLint | 1.0.0 / 7.1.1                       | 自动 memoization、编译诊断           |
| PDF.js                        | 6.3.289                             | worker、文档资源生命周期、注释坐标   |
| TanStack Charts               | 1.1.0                               | 生产图表、分组提示、键盘选择与参考线 |
| Recharts（仅开发对照）        | 3.10.1                              | tests/fixtures 中的历史性能基线      |

## 工具链与构建

生产笛卡尔图使用 `src/components/charts/CartesianChart.tsx` 与 `chart-model.ts`，代码统计的环图使用 TanStack 的 polar 标记。页面提供数据、系列、轴和参考线，不再依赖 Recharts 的组件或事件类型。缺失和非有限数值保留为空值；零值参与显示；堆叠按系列顺序分别累加正负值。工作台选择事件返回当前可见数据的行索引，由 ChartWorkbench 映射回源区间。参考线不进入选择集合。显式数值范围必须设置在 scale 实例上。

Recharts 仅作为开发依赖保留，以便运行 `tests/fixtures/embedding-charts-bench` 和代码统计历史对照；生产构建不引用它。独立 SVG 投影、Markdown 和编辑器不属于此次图表迁移。性能对照使用确定性合成数据、固定视口和生产构建，不能替代原生 WebView2 的实际验收。

- 2026-09-30 将 Tauri 稳定组件更新至 2.12.0；Wry 为 0.57.0，WebView2 COM 为 0.39.1。GTK 3 的上游依赖约束仍为 `glib ^0.18`，因此通过 `src-tauri/vendor/glib` 回移官方 `VariantStrIter` 安全补丁，保留真实的 0.18.5 版本与 MIT 许可证。补丁来源、兼容约束及移除条件见 [GLib 补丁记录](../src-tauri/vendor/glib/LML-PATCH.md)。GTK / GLib 不参与 Windows 目标编译。
- npm 默认源及锁文件中的 tarball 地址统一使用 `https://registry.npmmirror.com`；安全审计使用 npm 官方源。锁文件保留完整性哈希，不能只改下载地址而跳过内容核对。

- Node.js 最低版本为 22.12.0，见 `package.json` 的 `engines`。Vitest 5 与 Babel 集成插件都要求此版本；开发和 CI 应使用符合要求的 Node.js。
- Vite 8 使用 `build.rolldownOptions.output.codeSplitting` 配置 vendor 分包，避免继续增加已弃用的 `rollupOptions` / `manualChunks` 配置。未匹配 vendor 组的模块仍由 Rolldown 自动分包，路由继续按动态 import 加载。
- React 插件 6 使用 Oxc 做 JSX 和 React Refresh 转换。React Compiler 采用稳定的 Babel 插件，通过 `reactCompilerPreset` 和 `@rolldown/plugin-babel` 接入。
- TypeScript 使用 ESM、`moduleResolution: "bundler"`、现代 JSX 和 strict 检查。别名通过 `paths` 定义，Vite 的 resolve alias 与其一致。无需已弃用的 `baseUrl`；TS 6 的 `DOM` 已包含 iterable 声明。
- Vitest 与 coverage-v8 使用同一版本。测试保持隔离；mock 在每个测试中建立预期实现，不依赖前一个测试的调用历史。Vitest 5 默认清除调用历史，但不清除 mock 实现。

依据：[Vite 8 迁移指南](https://vite.dev/guide/migration)、[Rolldown 分包](https://rolldown.rs/in-depth/manual-code-splitting)、[Vitest 5 迁移指南](https://vitest.dev/guide/migration/)、[TypeScript 6 发布说明](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html)。

## React Compiler 全前端接入

生产编译范围与完整 Compiler lint 规则共用 `scripts/react-compiler-scope.mjs`，覆盖全部 `src/**/*.ts`、`src/**/*.tsx`，包括所有路由页面、共享组件和 hooks。常规 CI 与 `npm run lint:compiler` 均执行完整推荐规则并要求零警告。

派生数据在 render 中计算；需要在输入变化时清除的本地草稿和结果使用受条件保护的当前组件状态调整。Effect 负责订阅、DOM 与原生资源操作、异步请求及取消，避免先展示旧结果再同步清空。异步结果须核对请求身份，卸载时释放资源。

TanStack Form 使用字段订阅及 Store selector 读取状态；通过 `isDefaultValue` 比较保存基线，保留保存边界的 Zod 转换。TanStack Virtual 的可变实例集中在 `useVirtualizerSnapshot` 适配层：该函数使用官方 `"use no memo"` 指令，每次更新复制虚拟项并返回尺寸、测量和滚动入口；消费这些快照的页面与列表仍正常编译。仅这个互操作边界对 `incompatible-library` 提供具体解释，禁止扩大为页面级或全局规则关闭。

测试中的外部 store 替身必须通过 `useSyncExternalStore` 或真实 QueryClient 发出更新通知；修改 mock 数据后强制父组件重渲染，不能代替实际订阅语义。

不要批量删除已有 `useMemo`、`useCallback` 或 `memo`。已有 memoization 可能约束 effect 依赖和对象身份；修改前应有行为测试。新代码可优先依靠 Compiler，只有需要精确控制身份或有测量依据时才手工 memoize。

React 19.3 的 View Transitions、Fragment refs 是可选功能。应用动画仍遵守 Windows 减少动态效果和现有 Fluent 动效规范；新增 API 应服务具体交互，不能以升级为由替换已有交互语义。

依据：[Compiler 与现有 memoization](https://react.dev/learn/react-compiler/introduction)、[Hooks ESLint 推荐规则](https://react.dev/reference/eslint-plugin-react-hooks)、[不兼容库与 useWatch](https://react.dev/reference/eslint-plugin-react-hooks/lints/incompatible-library)、[Compiler 指令](https://react.dev/reference/react-compiler/directives)、[状态与 Effect](https://react.dev/learn/you-might-not-need-an-effect)、[React 19.3](https://react.dev/blog/2026/09/09/react-19-3)。

## PDF.js 文档资源

- 库与 worker 由同一个 `pdfjs-dist` 包构建，worker URL 由 Vite 生成；不单独引用不同版本的 CDN worker。
- `getDocument()` 返回 `PDFDocumentLoadingTask`。它同时负责已加载文档和 worker 的生命周期，关闭、替换、失败或卸载时销毁 task；同一 task 的清理只执行一次。
- 替换文档前等待旧 task 的 `destroy()` 完成，并在每个 await 边界核对加载 revision。较早的文件读取或加载完成不得覆盖用户后打开的文件。
- 渲染任务在 effect 清理时取消。注释矩形通过 viewport 的 `convertToViewportPoint` 转换四个角并求边界，不额外叠加 scale，覆盖缩放和旋转。
- 桌面端的原生文件选择与后端路径授权继续由 Tauri 流程完成；浏览器预览使用 FileDropzone 的文件输入。两种入口都保留格式校验，浏览器文件名不能替代 Windows 磁盘路径。

依据：[PDFDocumentLoadingTask API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFDocumentLoadingTask.html)、[PDF.js API](https://mozilla.github.io/pdf.js/api/)、[worker 版本一致性](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions)。

## 历史 Recharts 3 对照夹具

以下约定仅适用于开发对照夹具。生产图表已使用 TanStack Charts；工作台事件通过可见行索引传递，不再使用 Recharts 事件对象。

- 事件处理使用公开的 `MouseHandlerDataParam` 类型，不依赖已删除的 `CategoricalChartState` 或内部 props。索引可能是字符串或 null，选中数据前需校验范围。
- Tooltip formatter 接受库声明的输入类型。数值展示前检查实际类型，避免把空值、数组或文本强制当作 number。
- 保留默认开启的 accessibility layer。键盘事件不再通过 `onMouseMove` 传递；工作台的表格和明确选择操作提供独立的数据定位入口。
- 自定义图表内容可作为普通子组件，不新增用于读取内部状态的 `Customized` 包装。需要 Tooltip portal 或多轴 `axisId` 时按具体布局采用。

依据：[Recharts 3 官方迁移指南](https://github.com/recharts/recharts/wiki/3.0-migration-guide)。

## Tauri 2 通用约定

Rust crate、npm API 与 CLI 分别按其发布版本解析；当前版本见本文顶部与锁文件，插件独立维护版本。使用锁文件保证可复现安装。系统功能仍通过现有类型化 IPC 和 Rust Windows API 实现。

能力权限按窗口、命令和实际需求配置。依赖升级不扩大 capability、远程 URL 或文件访问范围；新增插件调用时查阅该插件的权限表并验证对应窗口。

依据：[Tauri 发布记录](https://github.com/tauri-apps/tauri/releases)、[插件权限](https://v2.tauri.app/learn/security/using-plugin-permissions/)、[Capability](https://v2.tauri.app/reference/acl/capability/)。

## 全页面迁移回归记录（2026-09-28）

2026-09-29 继续完成页面行为与共用机制优化，逐页清单、改动范围和最新验证结果见 [全页面工程优化记录](audits/all-page-modernization-2026-09-29.md)。

| 检查层级             | 结果与覆盖范围                                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 全量前端测试         | 221 个文件通过；1266 项通过、3 项跳过。全前端启用 Compiler 后执行。                                                                                 |
| 重点交互回归         | 13 个文件、61 项通过：虚拟范围快照、预览取消与重新启用、配置草稿、数据集对比、投影、代理、字体、资源分享与 Trace。                                  |
| 最终页面回归         | 5 个文件、45 项通过：PDF 原生授权入口与生命周期、注释列表、Embedding 实验室、配置文件切换的过期响应、透视坐标交互。                                 |
| 浏览器生产页面       | 检查 58 个页面入口（含嵌入式配置管理），未出现路由加载失败或持续加载。原生功能的宿主限制和读取失败状态按浏览器环境记录，未视为原生操作验收。        |
| PDF 真实 Worker      | 两轮加载两页 PDF；读取第二页文本与注释，scale 1.2 / rotation 90 渲染为 384 × 288；校验非空像素，销毁 task 和显式拥有的 Worker，控制台无错误或警告。 |
| Embedding 浏览器交互 | 两行输入即时显示两条有效语料；清空后恢复。模型推理、建库与保存仍需要 Windows 宿主及实际模型。                                                       |

全量测试中跳过的 3 项属于未设置 `LML_TOOL_PYTHON` 时的可选 Python 检查。随后指定现成的 Python 运行时补跑 `visual-opencv-script-native.test.ts`，27 项全部通过，覆盖这 3 项真实 AST / NumPy 检查；其中 cv2 边界仍使用 stub，不能据此宣称原生 OpenCV 数值算法通过。

PDF Worker 回归入口为 `tests/smoke/pdf-worker.html`，使用项目 `loadPdfJs()`、同包 worker 和公开的 `PDFWorker.create({ port })` API。它验证真实 Worker 和 Canvas，不代表主应用的文件选择端到端测试。浏览器工具未收到主应用文件输入的 filechooser 事件；原生文件选择与实际模型推理仍需桌面验收。

日志与浏览器快照位于本地忽略目录 `output/dependency-regression/`。构建保留两条已有 OpenCV 动态导入无效的提示；测试中的 jsdom `Window.scrollTo` 提示不构成测试失败。本次未用构建时间或自动 memoization 的覆盖范围推断用户端性能收益。

## TanStack Intent、Hotkeys 与 Store（2026-10-19）

Intent 作为固定版本开发依赖使用。执行 `npm run intent:list` 查看当前安装包的技能；开始对应任务前执行 `npm run intent:load -- <package>#<skill>`；依赖或权限列表变更后执行 `npm run intent:sync` 更新 AGENTS.md 中的受管块。先用 `npm exec --no -- intent install --dry-run` 审核生成内容。`package.json#intent.skills` 仅允许 Charts、Markdown、Highlight、React Table 和 Table Core 当前实际提供的技能，不自动信任全部依赖。Query、Virtual、Pacer、Hotkeys、Store 当前安装版本未被 Intent 发现技能时，查阅本地声明和官方文档，不假定存在可加载技能。Intent 不进入运行时，也不安装全局 hooks。

应用命令在 `src/lib/shortcuts.ts` 声明，用 `useAppShortcut` 注册；帮助列表复用同一声明。默认忽略输入控件、IME、长按和已处理事件，有可见弹窗或菜单时暂停后台命令。允许输入、覆盖层或捕获阶段的命令须在调用处明确指定；回调确认自身业务条件后才调用 `preventDefault`。工作台 Ctrl+O / Ctrl+S 仍要求唯一可用目标，保留模糊导入场景的原有处理。控件内部方向键、Enter、Radix Escape 和键盘可见性追踪继续由控件管理。快捷键是 Windows 约定，使用 Control，而非跨平台 Mod。

Store 负责跨组件客户端会话状态：数据集按 scope 建库，向量分析按任务 key 选择状态，决策实验按协议独立建库。使用 `createStore`、`useSelector`，更新通过 `setState`；不要增加第二份可变快照或手写通知集合。组件局部状态保留 React，服务端缓存保留 Query，任务节流保留 Pacer。聊天流的节流通知、取消和保存时序暂不改动；密钥仍只在会话内存中。

生产表单统一使用 TanStack Form，入口为 `src/components/ui/form-model.ts`，Fluent 标签、错误和控件适配在 `form.tsx`。7 个配置编辑器和 4 个设置表单共用这一边界。保存基线使用 `!isDefaultValue`，重置时同步 React 默认值输入，保存边界保留 Zod `safeParse` / `parse` 及原有序列化器。动态数组使用原生字段 API 并保留领域行 key，移除前一行后保留后一行的输入节点。早期取舍评估报告保留在 [tanstack-form-eval-report.json](acceptance/tanstack-form-eval-report.json)，全量迁移按后续用户决定执行。
