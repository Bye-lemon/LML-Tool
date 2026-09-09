# 冗余代码与启动优化审计（2026-09-05）

## Dry run

用户授权：本次修改和删除在 Dry run 后直接执行。生产入口扫描从 `src/main.tsx` 出发，包含静态导入、动态导入、类型依赖和 `new URL(..., import.meta.url)` Worker 入口；测试不作为生产入口。脚本：`node scripts/audit-unused.mjs`。

首轮扫描 416 个源码文件，402 个可达，12 个非声明文件不可达（另 2 个为不可达声明文件）。此前已清理旧 `ImageHistPage.tsx` 转发文件和 `ImageResultGallery.tsx`。

本轮删除范围：

- `src/pages/nlp/{ChatTemplatePage,ChunkingPage,CorpusPage,TextCleaningPage}.tsx`：路由已跳转到四个现行实验室，旧页面不再加载。
- `src/lib/nlp-chat{,-draft,-render,.worker}.ts`、`src/lib/nlp-chunking.ts`、`src/lib/nlp-cleaning.ts`：仅由上述旧页面及测试使用。
- `src-tauri/src/commands/nlp_chat.rs`：旧 Chat Template 页面独占命令，同时移除模块和命令注册。
- `src/lib/html.ts`、`tests/html.test.ts`、`.hint-trigger` 样式：旧字符串式问号提示由 React Tooltip 替代。
- `src/lib/visual/opencv-snippets.ts`、`tests/opencv-snippets.test.ts`：旧脚本生成器无生产引用，当前视觉工具使用现行导出实现。
- 旧功能专属测试：`nlp-chat.test.ts`、`nlp-chat-draft.test.ts`、`nlp-chat.interaction.test.tsx`、`nlp-chunking.test.ts`、`nlp-chunking-page.test.tsx`、`nlp-cleaning.interaction.test.tsx`、`nlp-corpus-page.test.tsx`。
- 混合测试只移除旧清洗/切块/脚本片段用例，保留文本差异、Token 对齐、正则与导出格式用例。
- 第二轮 Dry run：删除 `nlp-corpus.ts` 中旧检查页专用的 `inspectCorpus`、报告类型及 Worker 的 `inspect` 分支，保留 TXT/CSV/JSONL/Parquet 读取；混合测试保留解析与 Unicode 用例。
- 清理旧导航图标、Chat Template 标签和 `@huggingface/jinja` 直接依赖；该包仍是 Transformers 的传递依赖，锁文件中保留其解析记录。

保留范围：`nlp-corpus.ts`、语料读取 Worker、当前数据集工作台依赖及其测试；旧 URL 的重定向保留，避免历史链接失效。用户配置、缓存、模型、输入草稿均不删除。

删除前归档：`.venv/cleanup-20260905/retired-source.zip`；第二轮语料修剪归档：`.venv/cleanup-20260905/corpus-before.zip`。这些归档保存删除及机械修剪前的文件，用于恢复未提交代码；不会打包进应用。

## 启动与界面

NLP 顶部重复导航已移除；标题帮助统一使用问号 Tooltip。启动前展示轻量 SVG 字标及真实阶段日志；应用可用后退出，不为播放动画延迟启动。Windows Jump List 初始化移到独立线程；资源共享面板按相关路由加载；修复 StrictMode 托盘定时器重复执行；调整 vendor 分包，解除图表库与启动代码的耦合。

## 第一轮验证结果（后续聚焦变更见文末）

- 最终生产入口扫描：404 个源码文件，402 个可达，2 个为声明文件，非声明实现的不可达候选为 0。此结论是静态生产入口可达性检查，不等同于所有导出符号都不存在进一步精简空间。
- 直接依赖扫描仅提示 `@fontsource/geist-mono` 未被 TS 引用；核实其在 `src/index.css` 中导入，故保留。
- 启动 HTML 的入口和 modulepreload JavaScript 按文件去重后：1,235,701 → 790,267 字节，减少 36.0%。包含新增 2,296 字节启动脚本；SVG 为 20,269 字节，启动 CSS 为 1,924 字节。该指标不含页面后续懒加载，也不是桌面冷启动时间。
- `npm run typecheck`、`npm run lint:ci`、`npm run format:check`、生产构建通过；最后局部修改亦通过对应 Lint、格式和类型检查。
- 清理后全量前端测试：121 个现有测试文件通过，688 项通过、3 项跳过。新增启动测试修正测试环境文件读取和独立 Document 断言后，4 项全部通过。
- 最后针对启动、分词、Unicode、Token 对齐、字体和代码统计的回归：6 个测试文件、26 项全部通过。
- Rust：162 项通过、3 项忽略；生产 NLP Worker 与数据集 Worker 烟雾测试通过。
- 浏览器已验证第一轮生产首页、侧栏 NLP 导航、分词实验室问号悬停及页面显示。最终启动预览被浏览器自动审批超时阻断；已验证 SVG 字形的本地静态渲染，动画完整播放及最终浏览器流程尚未完成验收。Windows EXE 冷启动时长尚未测量。

## 本地复核

- `node scripts/audit-unused.mjs`：重新扫描生产入口依赖。
- `node scripts/preview-startup.mjs`：打开仅本机监听的 `http://127.0.0.1:4174/`，独立查看启动字标；此页故意不初始化应用，15 秒后会出现超时恢复入口。生产启动不等待该时间。
- `node scripts/generate-startup-logo.mjs`：从 Windows Segoe Script 字体生成固定 SVG 字形，不分发字体文件。
- 诊断日志、前后构建清单与静态字标预览归入 `.venv/cleanup-20260905/diagnostics/`。

## 2026-09-06 功能聚焦与界面复查

- Dry Run 后按本次授权移除 KMP/AC/Glob 匹配工作台、模式匹配数据集评测及仅服务它们的引擎、测试和 smoke 脚本；正则解析 Worker 保留并收敛为 AST/NFA 结构解析。移除旧单样本/数据集模式状态模块。用户数据与模型缓存未删除。
- 数据集分析独立为准备数据、选择分析、计算结果三步；预览 8 条记录。逐行对比使用同一来源文件的两列，保留原始行身份及缺失记录，避免过滤导致错位。BLEU/ROUGE 提供独立字段、分词方式、运行取消、来源快照和历史结果提示。
- 上传复用 shadcn Button/Input 构建的拖拽组件；Windows 主窗口关闭 Tauri 全窗原生拖拽接管，让 WebView2 HTML5 文件拖拽交由目标区域处理。浏览器验证不代替安装版 Windows 文件拖拽验收。
- 可复用文案与布局规则已写入 AGENTS.md 和设计规范；正则仅保留单样本操作，AST 和状态图统一使用实验室页签。前后瞻和反向引用保留 AST，不伪造 NFA。
- 生产入口扫描：409 个源码文件、407 个可达实现、2 个声明文件，未发现不可达实现候选。这不是所有导出符号均无冗余的证明。
- 全量前端回归：123 个文件通过，678 项通过、3 项跳过。类型检查、零警告 Lint、格式检查和生产构建通过。构建仍有第三方包 externalization、eval、循环分包及 OpenCV 大资源提示。
- 浏览器 1280×720 已检查数据集空态、8 行预览、分析选择、评分结果、逐行对比配置，以及正则短分支图、长表达式缩放和不支持断言的提示；真实 Worker 已完成示例评分及 8 行对比。导入/采样/下一步、分析配置与运行操作均可在首屏使用；长结果表和状态图在各自区域滚动。
- 本轮未测量 Windows EXE 冷启动耗时，不将首屏占位动画或资源体积变化等同于冷启动时长改进。
