# Markdown 与静态代码高亮迁移（2026-10-19）

用户接受裸 URL、www 地址、邮箱保持文字，显式 Markdown 链接保留可点击行为。正式 MMX 对话已使用 TanStack Markdown 1.0.0 和流式扩展，静态代码使用 TanStack Highlight 1.1.0。

共享实现：src/components/ui/code-highlight.tsx、src/lib/code-highlight.ts。语法按需注册 plaintext、TS、TSX、JS、JSON、CSS、HTML、Rust、Python、Shell。PowerShell 与其他未注册语法回退为转义纯文本，不执行 HTML。浅色/深色独立配色，强制颜色模式回退系统颜色。

本轮扩展位置：MMX 工具参数、订阅原始详情、决策实验请求快照、模型基准配置、模型信息、Tokenizer 评估元数据、Agent 复盘请求预览。原始日志、任意自然语言证据、路径与 CodeMirror 编辑器不经过 Markdown 解析。

主工程移除 react-markdown/remark-gfm；对比实验目录独立保留基线依赖。安装前后对照锁文件，现有依赖版本没有变化。

## 验证

- 全工程 TypeScript 检查通过。
- 本轮修改文件 ESLint、ChatMessage 与 CodePreview 的 React Compiler lint、Prettier 检查通过。
- 四个行为测试文件连续三轮通过，每轮 11 项：静态高亮保持文本、未知语言 HTML 转义、表格与代码复制、裸链接与显式链接、流式未闭合代码、工具状态、消息编辑与语音交互。
- 默认测试进程未继续输出，终止后改用 threads，三轮耗时 49.05 / 31.98 / 79.24 秒。
- 独立夹具构建通过，渲染真实聊天组件并使用模拟服务；浏览器确认工具 JSON 高亮和紧凑操作布局。截图覆盖浅色桌面、500px 窄窗口、深色桌面；没有控制台错误或横向溢出。
- 本轮为局部视觉自检，未独立评审；没有新增动效、说明文案或操作步骤。
- 未运行完整桌面发布构建，未验证真实 MMX 网络请求、原生系统高对比度或其他迁移页面的原生窗口效果。

截图目录：C:/Users/Administrator/.codex/visualizations/2026/10/10/01a12637-0570-7832-bcee-08f8f94ac88e/mmx-chat/tanstack-migration。
