# 功能体检与易用性打磨（2026-12-05）

范围：工作区里除 NLP 工具箱与视觉工具箱之外的全部功能。扫描只做只读审计，改进按批次落地并跑真实检查。

## 扫描方式

- 五域并行审计：系统（网络/环境/端口/SSH）、开发（工具链/软件源/DSH 插件/压测/决策试验台）、工具（网页导航/PDF/Base64/文档体检/代码量/生图）、资产与云（模型仓库/显存/镜像/商店/素材/EC2）、应用壳与设置（导航/命令面板/错误边界/设置/语音输入）。
- 每条结论要求 file:line 证据，能核对后端就读 src-tauri 对应命令；纯风格偏好、需要新设计稿或需要新后端能力的项不进清单。
- 分域报告：system.md、dev.md、tools.md、assets.md、shell.md（本目录）。

## 结论摘要

合计约 106 条，P0 0 条、P1 14 条、P2 92 条。没有发现会丢数据或破坏系统的 P0；问题集中在五类：

1. **编辑态/草稿生命周期**：弹窗、页签、页面切换时静默丢弃未保存内容（工作台配置、代理 PAC、环境场景、语音设置）。
2. **长任务离页即静默取消**：Podman 镜像下载、模型下载、文档体检重跑，用户切页就丢进度且没有提示。
3. **危险操作缺确认**：覆盖导入配置、移除已检测文件、取消收藏、强制关机、结束进程。
4. **加载态与空态混淆**：插件清单、模型列表在读取中显示「没有内容」，读取失败后控件永久禁用且无重试。
5. **功能级缺陷**：DSH 插件安装令牌顺序不一致导致「确认已过期」、生图结果不回填工作台、PDF 只能逐页点击。

各页面质量差异明显：CodeStats、EC2 的错误/空态/键盘覆盖较完整；模型仓库、文档体检、DSH 插件页的长任务与编辑态最需要补。

## 第一批落地（9 项）

| 功能 | 改动 | 位置 |
| --- | --- | --- |
| DSH 插件更新 | 令牌生成与实际安装共用同一份选择规范化（trim/排序/去重/空列表展开），修掉乱序勾选后必然「确认已过期」 | src-tauri/src/dsh_plugins/mod.rs、src-tauri/src/commands/dsh_plugins.rs |
| DSH 插件更新 | 清单加载中不再显示「没有可显示的插件」；筛选空态区分「没有可更新的」 | src/components/dsh-plugins/PluginTable.tsx、src/pages/DshPluginsPage.tsx |
| 容器镜像 | 任务状态提升到模块级 store，离开页面不再静默取消数 GB 下载；回到页面可见进度并可显式取消 | src/pages/toolchains/PodmanImagesPage.tsx |
| PDF 注释查看器 | 页码输入 + Enter 跳转、PageUp/PageDown 翻页（输入框内不拦截）；新文档加载失败不再先销毁当前文档 | src/pages/PdfViewerPage.tsx |
| 文档体检 | 有报告或修复副本时，移除/更换文件先二次确认并说明丢弃内容 | src/pages/DocLintPage.tsx |
| 应用壳 | ErrorBoundary 随路由重置，错误页给出「返回工作台 / 重新加载」，一次渲染错误不再锁死整个应用 | src/AppLayout.tsx、src/components/layout/ErrorBoundary.tsx |
| 智能输入法 | 词典/替换/应用规则等改动触发未保存离开确认，保存后归零 | src/pages/VoiceInputPage.tsx |
| 配置备份 | 覆盖导入前二次确认并列出将被清空的配置段；自动备份路径改为页内常驻可复制 | src/pages/settings/ConfigBackupSettings.tsx |
| SSH 配置 | 表单按字段签名同步同名主机的新值，只覆盖用户没改过的字段，避免保存界面没显示的差异 | src/components/ssh-config/HostForm.tsx |
| 模型仓库 | 切到「模型列表」即自动读取，区分加载/空/失败三态，空态引导去下载模型 | src/pages/ModelResourcesPage.tsx、src/components/model-inventory.tsx |

## 验证（真实输出）

- `npm run typecheck`：通过。
- `npm run lint:ci`（--max-warnings 0）：通过。
- `npm run lint:compiler`：通过。
- `npm run format:check`：All matched files use Prettier code style。
- `npm test`：311 个测试文件通过，1803 项通过、3 跳过。基线原本有 1 个既有失败（tests/pdf-native-open.test.tsx:147 同步取 alert 早于 React 提交），本次按测试缺陷修正。
- `npm run build`：通过（37.5s）；仅保留既有的 chunk 体积提示。
- `cd src-tauri; cargo check`：通过；`cargo test --lib dsh_plugins::confirm_tests` 5 项通过（乱序/重复/空白/空列表/令牌只认规范序）。
- `npm run ipc:check`：IPC DTO contract is current（命令返回值变化不影响生成类型）。
- 浏览器冒烟（Vite web fallback，无 Tauri）：应用壳正常挂载；智能输入法页在无 Tauri 环境显示错误态与「重新读取」；模型仓库切到「模型列表」立即触发读取，失败时显示 QueryErrorState 与重试。截图：voice-input-web.png、model-records-states.png。

## 未覆盖 / 留待后续

- 原生窗口行为（Mica、DPI、Narrator、Tauri 关窗拦截、原生文件选择）在本次沙箱内没有实机验证，需要普通用户会话跑 `npm run tauri:dev` 或安装版复核。
- 审计清单中的其余项（生图结果回填、文档体检规则改动重跑、代理/环境页签草稿、素材取消提示、设置页读取重试、命令面板最近操作等）按批次继续，第二批见下文。

## 第二批落地（10 项）

| 功能 | 改动 | 位置 |
| --- | --- | --- |
| 命令面板 | 最近操作不再产生「点了没反应」的死项：EC2 记录跳 /ec2、工作模式跳 /home、网络记录带 profile 跳网卡页；未知动作不关闭面板 | src/lib/command-items.ts、src/components/layout/CommandPalette.tsx |
| 工作台 | 「配置模式」弹窗有未保存改动时关闭需确认（放弃修改 / 继续编辑） | src/pages/HomePage.tsx、src/components/env/EnvironmentScenesPanel.tsx |
| 素材搜索 | 用户取消导出改为中性提示，不再弹红色错误；真实失败仍报错 | src/pages/MaterialsPage.tsx |
| 商店软件 | 取消收藏前二次确认并说明重新收藏会按当时版本重新记录 | src/pages/StoreAppsPage.tsx |
| GPT-Image 生图 | 任务成功后自动读取结果回填工作台（多任务按完成顺序、互不覆盖），完成提示 + 系统通知；工作台删除/修改结果/共享恢复可达 | src/pages/ImageGenPage.tsx、src/components/image-gen/imageGenResults.ts |
| GPT-Image 生图 | 图库「复用参数」后切回工作台并提示已填入 | src/pages/ImageGenPage.tsx |
| 设置 · 网络代理 | 读取失败页内重试；加载中不再显示空表单 | src/pages/settings/NetworkProxySettings.tsx |
| 设置 · NLP 缓存 | 读取失败页内重试；桌面环境错误单独提示 | src/pages/settings/NlpCacheSettings.tsx |
| 设置 · 崩溃报告 | 目录读取失败可重试 | src/pages/settings/CrashReportSettings.tsx |
| 设置 · Agent 集成 | Skill/MCP 读取失败分别可重试 | src/pages/settings/AgentIntegrationSettings.tsx |

第二批验证：`npm test` 312 个测试文件通过、1823 项通过、3 跳过；typecheck、lint:ci、lint:compiler、format:check 全绿。

## 第三批落地（7 项）

| 功能 | 改动 | 位置 |
| --- | --- | --- |
| 本地代理 | PAC / 手动代理草稿有未保存改动时，切到「代理与排除规则」或离开前确认，并显示「未保存」徽标 | src/pages/net/ProxyPage.tsx |
| 环境变量 | 项目会话与环境场景面板首次进入后常驻（forceMount），切 Tab 不再丢草稿；切换已保存项/新建前确认 | src/pages/EnvPage.tsx、src/components/env/ProjectSessionPanel.tsx、src/components/env/EnvironmentScenesPanel.tsx |
| 模型仓库 | 下载中离开页面先确认「离开会取消当前下载，已下载分片保留可恢复」，不再静默取消 | src/pages/ModelResourcesPage.tsx |
| 文档体检 | 勾选规则不再中断并清空已有报告，改为「待重检」提示；检测/修复中规则列表禁用，手动重检才更新结果 | src/pages/DocLintPage.tsx |
| DSH 插件更新 | 安装确认框逐条列出插件名与「当前 → 目标」版本，超过 8 项注明总数 | src/pages/DshPluginsPage.tsx |

第三批验证：`npm test` 312 个测试文件通过、1835 项通过、3 跳过；typecheck、lint:ci、lint:compiler、format:check 全绿；`npm run build` 通过；`cargo check` 通过（仅存量 unused import 警告）。

## 第四批：本地代理页重排（2026-12-06）

用户反馈页面「设计有点奇怪」。逐条定位后重排：

| 问题 | 改法 |
| --- | --- |
| 页面标题与第一个页签都叫「本地代理」 | 页签改为「代理设置 / Profile 与排除规则」，标题只保留在页头 |
| 「应用 / 未保存」悬浮在顶部右侧，和它作用的表单不在同一容器 | 改为底部固定操作条（复用 SettingsSaveBar），左侧显示「未保存」徽标与「将应用：手动代理 / 设置脚本 / 两者」，按钮随可应用状态禁用 |
| 只读状态卡与编辑卡同等视觉权重 | 压成一行紧凑状态条（手动代理 / PAC / 自动检测 + 刷新），并标注「当前生效」「本页不修改」 |
| 左卡内容多、右卡只有开关和输入框，等宽双列失衡 | 左卡只保留开关 + Profile；排除规则独立成整宽卡片；两张方式卡内容量接近 |
| 整卡被 fieldset 包住，关闭开关后像页面坏掉 | 只让具体控件禁用，标题、说明与「关闭后应用会停用…」的后果说明始终可读 |
| 「本地(Intranet)地址不走代理」「排除 Profile」塞在手动代理卡里且无生效说明 | 合并为「排除规则」卡，标题下写明「仅在使用代理服务器时生效…两者同时开启时 Windows 优先使用设置脚本」 |
| 方法区标题用 label、排除区用 h2，层级不一致 | 三块标题统一为 h2，开关改用 aria-label 提供可访问名称 |
| 超宽屏输入框拉满 | 页面内容按设置页惯例限制在 100rem，Profile 选择与脚本地址各自设最大宽度 |

验证：新增 tests/proxy-layout.test.tsx（页签不再重复标题）与 3 条代理页用例（紧凑状态条与「本页不修改」、操作条待应用摘要、排除规则生效说明）；原有 23 条代理测试全部保留通过（26 条）。真机截图（1920×1021，暗色）见 [proxy-redesign-final.png](./proxy-redesign-final.png)、[proxy-redesign-dirty.png](./proxy-redesign-dirty.png)（未保存态）。

## 浏览器冒烟（第三批后）

Vite web fallback（无 Tauri）下加载 `/#/assets/models`、`/#/env`、`/#/net/proxy`：应用壳正常挂载（h1 分别为「模型资源」「环境变量」「本地代理」），页面级 IPC 失败显示既有错误态与重试，未出现白屏或未捕获异常。该环境冷启动首屏约需 1-2 分钟（Vite 依赖预构建），不属于产品问题。

## 剩余待办（按价值排序，未在本轮实施）

1. 环境变量：点 Profile 卡片立即写 HKCU\\Environment，应用前列出各变量旧值→新值并确认（system.md 第 3 条）。
2. 代理/网络：命令面板带 profile 跳转后缺少引导条，应用后 query 参数不清除（system.md 第 7 条）。
3. 端口管理：受保护进程行仍可点「结束进程」，被后端拒绝后原因未就地显示（system.md 第 6 条）。
4. 决策模型试验台：最长 300 秒的请求不可取消；每次输入重建含图片 base64 的完整请求（dev.md）。
5. 模型仓库：仓库文件全量渲染且逐行 includes 判定（O(n²)），大仓库需 Set + 虚拟化（assets.md 第 8 条）。
6. 其它：见 system.md / dev.md / tools.md / assets.md / shell.md 的 P2 清单。
