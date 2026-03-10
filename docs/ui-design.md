# 前端 UI/UX 与 Agent Skills

本项目的桌面端 UI 设计参考 [Vercel agent-skills](https://github.com/vercel-labs/agent-skills) 中的 **web-design-guidelines**，便于 AI 与人工在做界面时保持一致的可访问性、焦点与交互规范。

## 安装 Agent Skills（可选）

在项目根目录执行一次即可，之后 Cursor/Claude 等 Agent 在做「审查 UI」「优化界面」等任务时会自动参考这些技能：

```bash
npx skills add vercel-labs/agent-skills
```

安装后可用技能包括：

- **web-design-guidelines**：可访问性、焦点状态、表单、动效（prefers-reduced-motion）、排版、图片、性能、导航与状态、深色模式与主题、触控与 i18n 等 100+ 条规则。
- **react-best-practices**：若日后前端改为 React/Next，可参考其性能与包体优化规则。

## 本项目已落实的 UI 约定

- **焦点**：所有可聚焦控件使用 `:focus-visible` 显示清晰轮廓，避免仅鼠标点击时出现描边。
- **动效**：在 `prefers-reduced-motion: reduce` 下减弱或关闭动画（如 loading 旋转）。
- **排版**：使用系统字体栈、合理字号层级；数字等宽处使用 `tabular-nums`。
- **色彩**：主色、背景、边框、状态色通过 CSS 变量统一，便于后续做深色模式或主题切换。
- **触控**：主要按钮与导航具备足够点击区域（约 ≥44px 触控目标）。

后续新增页面或组件时，请继续遵循上述约定；做较大改版时可再次对照 agent-skills 的 web-design-guidelines 做一轮审计。
