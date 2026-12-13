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
| `eslint` 10 | 暂不升级 | Dependabot PR #27 因 `eslint-plugin-jsx-a11y` 等仍声明 eslint ^9 peer 而 ERESOLVE；等插件声明支持 eslint 10。 |
| `chrono` + `humantime`（xet） | 不迁移 | xet-* 1.8.1 仍依赖 chrono ^0.4 / humantime；迁移本项目 36 处调用也无法消除 advisory。等 xet 上游迁移。 |
| `hf-xet` | 固定 1.6.0 | 传输协议/API 固定；1.8.x 仍拖入 chrono/humantime，无安全收益。等上游移除或有安全公告。 |
| `tokenizers` / `nalgebra` / `tokei` | 不升级 | 稳定版 tokenizers 0.22.2 仍依赖 paste；tokei 15.0.0 仍用 term_size/chrono-tz，并新增 serde_yaml 0.9（重新引入 unsafe-libyaml）；明确保留 tokei 14.0.0。等 tokenizers 1.0 稳定。 |
| `pin-utils`（AWS SDK） | 暂缓 | 需整条 AWS SDK 升级才可能移除，成本高于收益。 |
| `reqwest` 0.13 | 暂留 `0.12` | 0.13 的 `rustls` 特性固定 aws-lc-rs，即本项目在 Windows MSVC 上刻意避开的 aws-lc-sys；换 `rustls-no-provider` 又要在每个入口和测试里安装进程级 CryptoProvider，31 处 client 构造一起改。0.12 仍在维护，等 0.13 给出 ring 直选或独立证书源特性再评估。 |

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

## 8. 手绘图标索引：依赖、缓存与 Rust 的边界

- 检索用 `sketch-svg-match@0.1.1`（MIT、零依赖、dist 约 111 KB）：纯 ESM，不依赖 DOM 与 Canvas，所以能整个放进 Web Worker；SVG 光栅化、轮廓提取和向量量化都由它完成，不在 Rust 里重写一遍。
- 版本写死：0.1.x 阶段 API 与 `SKM1` 二进制格式都会变，跨版本读旧索引会静默失配。升级前重跑手绘查询与 `tests/sketch-search.test.ts`，索引缓存按 `集合@catalog 版本` 自然失效。
- 索引缓存放 WebView 的 IndexedDB（`lml-sketch-index`），不落 `config_dir`：它是从 catalog 派生的中间产物，丢了只是重建一次（31,246 个图标约 8–16 秒），不参与备份与导出。
- Rust 只做两件事：`materials_sketch_pack` 把已缓存 catalog 导出成一行一个图标的文本包，`materials_resolve` 按集合与名称补回 SVG、许可与来源。手绘结果因此与关键词结果共用同一套详情、复制和导出链路。
- Iconify 的 `aliases` 只进关键词索引，不进手绘索引。别名与父图标是同一个图形，进索引会让同一形状出现两次，而手绘结果按名称归并、合不掉它们。命中别名时返回父图标的卡片：旧名（如 `check-circle` → `circle-check-big`）只扩大能搜到的措辞，不额外出卡，也不改变复制与导出用的名称。

## 9. DSH 插件安装的子进程边界

- 安装、回滚和 daemon 脚本一律走 `process::run_observed`：pnpm 与它拉起的 node 挂在 Job Object 上，超时或取消时杀的是整棵进程树，不会留下占着 node_modules 的子进程。
- 超时三档：查询 60 秒、daemon 脚本 90 秒、pnpm 安装与回滚 20 分钟。20 分钟不是性能指标，而是「冷缓存正常安装」与「卡死的 registry 请求」之间的分界；超过就交给用户按取消。
- 取消只停进程，不回滚 node_modules。已经落盘的包留在磁盘上，所以界面上说「清单与锁文件已回退，依赖可能停在半完成状态」，并提示重新安装一次。
- 同一时刻只允许一次安装或回滚。两次并发会各自改写 package.json，失败的那一半没人收拾，所以第二次调用直接报错而不是排队。
- 复核条件：pnpm 提供可中断的事务式安装时，重新评估「取消不回滚依赖」这条。

## 10. 下载取消的三种原语

- 分词器加载原本没有取消，这次补了一个进程内标志：分块循环、等待共享下载锁、uv 转换三处都会检查它，转换进程走 Job Object 连树一起停。
- Embedding 用 epoch：`nlp_embedding_begin` 每次加一，旧 job 的检查全部失效。「取消」在这里等于「作废这一轮」，所以页面按钮与任务面板调用同一个 `nlp_embedding_cancel(job)`。
- 模型资源与素材用查表加 `Arc<AtomicBool>`，镜像拉取用单槽标志。它们的取消粒度和副作用各不相同，活动层只调用各子系统已有的入口，不发明第六种语义。
- 复核条件：新增下载入口时先确认它属于哪一种原语；三种都不适合（例如没有可中断点）时，先在入口补检查点再登记活动。

## 11. 长驻服务在活动面板里只列不归档

- 端口转发是服务不是任务：它没有完成态，只有「在跑」和「已停止」。所以面板里只出现运行中与错误两类，停止后整行消失，不留历史记录。
- 动作名称由后端给出（停止 / 取消任务 / 取消排队 / 取消安装 / 取消录音），前端不按来源猜文案。这样以后新增一类活动，面板不需要跟着改。
- 隧道状态变化不反向调用活动推送：port_forward 的 stderr 读取线程在持有数据锁时调用 emit，从那里回调活动层会和面板的 list() 形成锁序反转。所以面板改为监听 port-forward-changed 事件，收到后拉一次列表。
- 本机推理运行时是真的常驻子进程：空闲 300 秒自动回收，面板里也能手动停止。停止在空闲时直接丢掉进程，正在推理时置一个停止标志让等待循环在 50 毫秒内退出。不能用阻塞式释放——推理线程在整段推理期间占着运行时锁，阻塞释放会让面板一直等到推理结束。
- 语音输入的监听是常开特性，不是会结束的活，所以不列进面板。列出来的是录音、识别、整理这三段，动作是取消；空闲、就绪、失败都不留「进行中」的行。
- 复核条件：如果要保留服务的历史（比如记录隧道断过几次），应另开一块服务记录，而不是把停止事件塞进任务历史。

## 12. 没有百分比的准备阶段

- 首次本机推理要现场装 Python 依赖。uv 的进度输出不是机器可读的，所以这里不造百分比：活动行只写阶段和模型名，进展靠已用时间判断。假进度比没有进度更糟，用户会把卡在 80% 当成快好了。
- 取消会杀掉整棵进程树，但已经落盘的 wheel 不回滚。uv 有缓存，所以取消后重来通常比第一次快。
- 复核条件：uv 提供结构化进度（或能读到它自己的进度条输出）时，再换成真实百分比。
