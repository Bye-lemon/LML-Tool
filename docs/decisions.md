# 决策记录（ADR）

只记录「代码本身看不出原因」的取舍和冻结项；实现细节以源码与测试为准。新增决策时追加一节，并写清触发复核的条件。

## 1. React Compiler 全量启用，不批量删手工 memoization

- 范围与推荐 lint 共用 `scripts/react-compiler-scope.mjs`，覆盖全部 `src/**/*.ts`、`src/**/*.tsx`。
- 派生值在 render 中直接计算；输入变化时要清除的草稿用受条件保护的当前组件状态调整；Effect 只负责外部同步、订阅、异步与取消。
- 既有 `useMemo` / `useCallback` / `memo` 可能约束 effect 依赖和对象身份，只有行为测试和测量能证明可删。新代码优先依靠 Compiler。
- `useVirtualizerSnapshot` 是唯一允许 `"use no memo"` 的互操作边界；它复制虚拟项并返回尺寸、测量与滚动入口。不得扩大为页面级或全局关闭。

## 2. UI SDK 双包精确锁定

- `@ui-sdk/react` 与 `@ui-sdk/core` 必须同一精确版本，不使用 `^`/`~`：行为、ARIA 与焦点由 React parts 提供，primitive 由 core 提供，版本漂移会出现渲染契约不一致。
- 视觉仍由 `windows-theme.css` 与 Tailwind 负责；不引 `@ui-sdk/core/web.css`，否则两套视觉层互相覆盖。
- `npm run check:agent` 断言版本与 CSS 入口；ESLint 阻止业务页面绕过 `src/components/ui/`。

## 3. 冻结的依赖与复核条件

| 项 | 状态 | 原因 / 触发条件 |
| --- | --- | --- |
| `@tanstack/react-virtual` | 固定 `3.14.3` | 3.14.31 在 jsdom 下让虚拟化导航列表渲染后清空可见区间（`tests/nav-page.test.tsx`）；3.15 发布后验证并恢复覆盖再升级。 |
| `lru` | vendored 0.16.4 + `RUSTSEC-2026-0253` ignore | Tantivy 仍要求 lru 0.16；`src-tauri/vendor/lru/LML-PATCH.md` 回填 pop panic 修复。Tantivy 接受 lru ≥ 0.18.2 后删除补丁与两处 ignore（cargo-audit / Dependabot）。2027-06-30 复核。 |
| `eslint` 10 | 暂不升级 | Dependabot PR #27 因 `eslint-plugin-jsx-a11y` 等仍声明 eslint ^9 peer 而 ERESOLVE；等插件声明支持 eslint 10。 |
| `chrono` + `humantime`（xet） | 不迁移 | xet-* 1.8.1 仍依赖 chrono ^0.4 / humantime；迁移本项目 36 处调用也无法消除 advisory。等 xet 上游迁移。 |
| `hf-xet` | 固定 1.6.0 | 传输协议/API 固定；1.8.x 仍拖入 chrono/humantime，无安全收益。等上游移除或有安全公告。 |
| `tokenizers` / `nalgebra` / `tokei` | 不升级 | 稳定版 tokenizers 0.22.2 仍依赖 paste；tokei 15.0.0 仍用 term_size/chrono-tz，并新增 serde_yaml 0.9（重新引入 unsafe-libyaml）；明确保留 tokei 14.0.0。等 tokenizers 1.0 稳定。 |
| `pin-utils`（AWS SDK） | 暂缓 | 需整条 AWS SDK 升级才可能移除，成本高于收益。 |

- 安全审计：`npm audit --registry=https://registry.npmjs.org`（镜像源不实现 audit API）与 `cargo audit --file src-tauri/Cargo.lock`；CI 每次推送执行。
- DSH 沙箱内 `cargo update/fetch` 可能因 schannel 报 `SEC_E_NO_CREDENTIALS`，`npm` 缓存需指向工作区；这是环境限制，不是依赖故障。

## 4. PDF.js 生命周期

- 库与 worker 来自同一个 `pdfjs-dist` 包，worker URL 由 Vite 生成；不混用不同版本的 CDN worker。
- `getDocument()` 的 `PDFDocumentLoadingTask` 同时拥有文档和 worker。关闭、替换、失败或卸载时销毁 task，且只清理一次。
- 替换文档前等待旧 task 的 `destroy()`，每个 await 边界核对加载 revision；较早的读取或加载完成不得覆盖后打开的文件。
- 渲染任务在 effect 清理时取消；注释矩形用 viewport 的 `convertToViewportPoint` 转换四个角，不叠加 scale，覆盖缩放和旋转。

## 5. Tauri 2 能力边界

- Rust crate、npm API 与 CLI 按各自发布版本解析，插件独立维护版本；锁文件保证可复现安装。
- 升级依赖不扩大 capability、远程 URL 或文件访问范围。新增插件调用时查阅该插件权限表，并验证对应窗口。
- 原生窗口外框、Mica 与崩溃证据的归属见 `AGENTS.md`；发布、签名和更新验收见 [windows-release.md](windows-release.md)。

## 6. 图表例外

- 统计图表统一 TanStack Charts；Recharts 只保留在 `tests/fixtures` 作为历史性能对照，生产依赖图不引用。
- 正则结构图、向量投影、Trace 时间轴和证据关系允许 SVG / Canvas；图像掩膜编辑用 Konva；单值额度环和音频波形允许局部 SVG。

## 7. 去掉 base-ui 与 vendored 组件源码

- Dice UI 的 data-table / stepper / sortable 依赖 Base UI 的 `useRender`、`mergeProps` 与 `@diceui/combobox` 原语，把三个第三方包和一份脱离上游的源码副本一起带进仓库。表格布局早期参考它的 DataTableLayout（MIT），重写后不再包含其源码。
- 现在的分工：表格特性包与状态订阅在 `src/components/ui/data-grid.tsx` 里直接注册；步骤条按 tablist 语义由适配层自己实现，完成态按步骤顺序推断、显式 `completed` 优先；排序保留 dnd-kit，只重写外壳与中文播报。
- 代价是步骤条的焦点、键位和禁用语义由我们自己维护，`tests/stepper.test.tsx` 固定了 manual / automatic 激活、禁用步骤跳过、方向键与 Home/End、`forceMount` 面板这几条行为。ESLint 仍禁止 `@base-ui/*` 与 `@radix-ui/*`，避免依赖悄悄回流。
- 复核条件：需要步骤切换前校验（`onValidate` 一类）或多列步骤条时，先评估 `@ui-sdk/react` 的 tabs 控制器再决定是扩展现有实现；dnd-kit 出现无障碍或维护性问题时，按「键盘优先的按钮式排序」评估替代。

