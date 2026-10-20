# MMX Markdown + Highlight 验证

初次评估结论：**性能与体积收益成立，但存在裸链接行为差异。** TanStack Markdown 1.0.0 在这组实测中没有 GFM 裸链接扩展：裸 HTTPS URL、`www` 地址和邮箱保持文字，当前渲染器会生成链接。2026-10-19 用户接受裸链接保持文字，正式工程已迁移，不再要求补齐自动链接。Highlight 可作为静态聊天代码的独立候选，不能代替 CodeMirror 编辑器。

本目录保留迁移前后的独立对比与历史实测。正式 ChatMessage 已迁移；基线 react-markdown/remark-gfm 依赖现仅保留在此实验目录。MMX 后端与 CodeMirror 保持原实现。

## 重跑

从仓库根目录执行；根项目工具链需已安装。

```powershell
npm ci --prefix experiments/mmx-markdown-eval --cache .cache/npm --ignore-scripts --legacy-peer-deps
npx vitest run --config experiments/mmx-markdown-eval/vitest.config.mjs
npx tsc --noEmit -p experiments/mmx-markdown-eval/tsconfig.json
node scripts/mmx-markdown-eval-build.mjs
npx vite build --config experiments/mmx-markdown-eval/vite.config.mjs --mode compare
python -m http.server 5217 --bind 127.0.0.1 --directory .cache/mmx-markdown-build/compare
```

打开 `http://127.0.0.1:5217/`。页面支持内容选择、字符级流式播放、深浅主题、系统色回退预览和真实 DOM 更新基准。`--legacy-peer-deps` 仅用于这个没有安装 React/Octane peer 的隔离包；运行和构建复用根项目 React。它避免为不使用的可选框架下载依赖，不修改根项目安装策略。

## 行为结果

| 检查 | 实测结果 |
| --- | --- |
| 表格、转义管道、对齐 | 两者生成表格，内容保留 |
| 任务列表 | 两者生成禁用复选框，勾选状态一致 |
| 删除线、三级嵌套列表 | 两者保留 |
| 中文软换行 | 两者保留段内换行，浏览器按正常空白规则排版；未强制插入 `<br>` |
| 裸 URL、www、邮箱 | 当前 GFM 生成链接；TanStack 保持文字，属于兼容性缺口 |
| 显式 Markdown 链接 | 外部链接继续 `target="_blank" rel="noreferrer"` |
| 未闭合围栏、链接、强调、表格 | 每个字符边界更新均可渲染；补齐后与一次性完整渲染相同；未闭合行内语法先显示字面文本 |
| 未闭合链接中的裸 URL | 当前 GFM 可能先把其中 URL 链接化，TanStack 不会，因此流式中间状态也有差异 |
| 未知语言、PowerShell | 纯文本回退，源码转义；当前选择的 Highlight 语言集不含 PowerShell |
| 代码复制 | 复制回调验证高亮前原文；适配 TanStack 缺少末尾换行的差异，保持当前复制内容 |
| HTML、危险链接 | 本语料未生成 script 节点或 javascript href；不等于完整安全审计 |
| 流式元数据 | 显式关闭 frontmatter 和动态 heading IDs；保留当前聊天语义 |

`results/behavior.json` 保存逐案例观察。测试明确断言已发现的裸链接差异，不通过改写源文本或假装等价让测试变绿。复制按钮在浏览器出现成功反馈；系统剪贴板内容未独立验收。

4 组行为检查在隔离线程配置下连续三次通过（17:20、17:24、17:25）；独立 TypeScript、相关 ESLint、Prettier、三个体积入口及比较页构建通过。早先 fork worker 启动超时属于主机执行环境失败，切换线程后重跑，未放宽行为断言。代码位于主工程 `src`/`tests` 类型检查和默认测试发现范围之外，避免在未安装验证依赖的 CI 中引入新的必需包。

## 实际构建体积

Vite 8 production-minified 的三个独立入口；共同包含 React、项目 Button/Tooltip、复制/链接包装。统计所有入口 JS，排除相同字体和 CSS。不是整个桌面应用体积，也不是官方公布的包体积。

| 入口 | JS 原始字节 | gzip 字节 | Brotli 字节 |
| --- | ---: | ---: | ---: |
| 当前 react-markdown + GFM | 460814 | 142784 | 122315 |
| TanStack Markdown，无高亮 | 324054 | 103539 | 89375 |
| TanStack Markdown + Highlight | 345389 | 111400 | 96277 |

候选相对当前 gzip 减少 31384 字节，约 22%。所选高亮相对无高亮入口增加 7861 gzip 字节。仅注册 plaintext、TS、TSX、JS、JSON、CSS、HTML、Rust、Python、Shell；未导入全语言根入口。见 `results/bundles.json`。

## 浏览器更新性能

22789 字符合成回复，包含 80 组标题、段落、GFM 表格/列表和代码；每轮分 32 次累计更新，重复两轮。每次计时包含 React 同步提交和强制布局，分批让出主线程；未测网络、模型、Tauri IPC、完整消息历史或真实用户输入延迟。

| 入口 | 两次测量 P50 | 两次测量 P95 | 每次 64 更新总时间 |
| --- | --- | --- | --- |
| 当前 | 72.8 / 81.2 ms | 121.5 / 152.2 ms | 4585.5 / 5128.0 ms |
| TanStack，无高亮 | 19.5 / 14.5 ms | 29.8 / 31.1 ms | 1199.9 / 1105.7 ms |
| TanStack + Highlight | 19.4 / 15.2 ms | 30.4 / 33.0 ms | 1209.9 / 1085.7 ms |

这是共享 Windows 主机上的顺序测试，受当时负载和语法覆盖差异影响，不能把倍数当作通用承诺。候选仍超过 16.7 ms 帧预算，需要批量处理高频 token 更新。两者都重新解析累计全文；该实现不引入自制增量解析器。当前样例的重复代码不代表复杂语法高亮质量。见 `results/browser.json`。

## 主题与验收边界

浏览器实际计算色确认了浅色白底和深色 `#0d1117`，以及关键词、字符串等 token 切换。GitHub light/dark 主题全部 token 对各自背景的理论最低对比度为 4.55 / 6.15；结果在 `results/theme-contrast.json`，仅是实色计算，不替代实际屏幕测量。

系统色回退预览中 token 均切换为 CanvasText，代码底为 Canvas；浏览器实际 `forced-colors: active` 为 false。**Windows 原生高对比度模式未验收**。验证样式另提供 `@media (forced-colors: active)`，不关闭 forced-color-adjust。

真实截图位于本会话可视化目录 `mmx-markdown-eval`；截图工具保存后可能因临时浏览器文件占用返回 EBUSY，应分别记录产物检查与命令退出状态。

## 官方参考

- [TanStack Markdown React](https://tanstack.com/markdown/latest/docs/guides/react)
- [Markdown syntax highlighting](https://tanstack.com/markdown/latest/docs/guides/syntax-highlighting)
- [TanStack Highlight installation](https://tanstack.com/highlight/latest/docs/installation)

这些资料用于选择 API；上述兼容性、体积与性能结论来自本次代码与测量。
