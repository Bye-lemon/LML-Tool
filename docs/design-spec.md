# 前端设计规范（Design Spec）

本项目的桌面端采用**工业 / 工程师风格**：克制、可读、偏配置/控制面板气质，避免通用「AI 感」卡片与渐变。以下为整体设计约定，新增或改版界面时请保持一致。

---

## 1. 设计方向

- **调性**：工业感、工具感、偏 utilitarian；像配置面板或 spec 表，而非消费级 App。
- **原则**：信息密度适中、层次清晰、主色仅作强调（不铺满）；留白与边框定义区域，少用大圆角与柔和阴影。
- **差异化**：左线强调块、等宽键名、端口/数值的 mono 输入；不采用紫色渐变、Inter/Roboto、通用卡片堆叠。

---

## 2. 字体

| 用途 | 变量 | 字体栈 |
|------|------|--------|
| 正文 / 标题 | `--font-sans` | Outfit, Noto Sans SC, system-ui, sans-serif |
| 代码 / 键名 / 端口 | `--font-mono` | JetBrains Mono, Noto Sans SC, ui-monospace, monospace |

- 配置项键名、端口号、工具 ID 等使用 `font-family: var(--font-mono)`。
- 数字输入建议加 `font-variant-numeric: tabular-nums` 避免抖动。

---

## 3. 色彩

- **主色**：青绿（teal）— 浅色主题 `#0d9488`，深色 `#2dd4bf`，用于强调、选中态、左线块。
- **背景**：浅色为暖纸灰 `#f5f4f0`，深色为锌底 `#0f0f10`；卡片/区块用 `--bg-card` / `--bg-elevated`。
- **文字**：`--text-primary` / `--text-secondary` / `--text-tertiary` 三级层次。
- **边框**：`--border-subtle`、`--border-light`，不抢眼。
- **状态**：success / danger / warning 使用变量，不临时写死色值。

禁止：紫色渐变背景、白底+紫主色、大面积渐变装饰。

---

## 4. 间距与圆角

- **间距**：`--space-xs`(4px) ～ `--space-2xl`(32px)，组件内用 `--space-sm/md/lg` 保持节奏。
- **圆角**：`--radius-sm`(6px)、`--radius-md`(10px)、`--radius-lg`(14px)；设置页区块可用「左侧直角 + 右侧圆角」形成左线块。
- **动效**：`--transition`(0.18s ease)；尊重 `prefers-reduced-motion`（见 [ui-design.md](./ui-design.md)）。

---

## 5. 组件模式

### 5.1 左线强调块（Block）

用于「通用设置」「MCP 基础」等成组配置：

- 容器：`border: 1px solid var(--border-subtle)`，`border-left: 3px solid var(--color-primary)`。
- 圆角：`border-radius: 0 var(--radius-md) var(--radius-md) 0`（左侧直角）。
- 背景：`--bg-card`（深色用 `--bg-elevated`）。
- 标题：小写 + mono，如 `close_behavior`、`autostart`，用 `--text-secondary`。

### 5.2 选项行（Option Row）

二选一或多选一时，用紧凑列表替代大卡片：

- 外层：细边框 + 小圆角，内部多行。
- 每行：左内边距 + 左侧 3px 竖线（透明），选中时竖线为 `--color-primary`，背景为 `--color-primary-bg`。
- 键名用 mono，说明用 `--text-secondary`。

### 5.3 端口 / 数值输入

- 宽度：至少容纳 5 位数字（如 `min-width: 6.5ch`），避免数字被裁切。
- 样式：mono、tabular-nums；可与后缀（如 `1–65535`）同处一栏，后缀小号、tertiary。
- 焦点：用 `:focus-within` 给外层容器加 focus ring，而不是只给 input 加。

### 5.4 Tab（如 基础 / EC2 / 网卡 / 代理）

- 与网络页一致：`.net-tabs` + `.net-tab`，底边线高亮当前项，主色用于激活态。
- 不采用大圆角 pill 或图标+文字混排过重的样式。

### 5.5 工具列表（MCP 工具勾选）

- 表格式列表：细边框、行分隔；每行 checkbox + 工具 ID（mono、小号）+ 名称 + 描述。
- 行 hover 仅背景略变，不加大阴影。

### 5.6 提示类文本（标题 + ? + 悬停说明）

- **统一约定**：所有页面的说明类文案采用「标题后加小问号，鼠标指向后浮窗显示说明」。
- 实现：标题后追加 `<abbr class="hint-trigger" title="说明内容">?</abbr>`，样式类 `.hint-trigger` 提供小号问号、`cursor: help`、悬停变色；说明内容写在 `title` 中，由浏览器原生浮窗显示。
- 所有设置页（通用、MCP、功能开关、配置编辑等）的区块标题或配置项说明均按此规范统一，避免在正文中堆砌长句说明。

---

## 6. 避免（Don'ts）

- 不用 Inter、Roboto、Arial、Space Grotesk 等泛用字体作主字体。
- 不用紫色渐变、白底紫主色、或「AI 感」大圆角卡片堆叠。
- 不在设置页使用大面积径向渐变、过多阴影或装饰线；若需层次用左线块和边框即可。
- 数字/端口输入不做成过窄的「一小格」，保证 5 位数完整显示。

---

## 7. 与现有实现对应

- **样式文件**：`src/style.css` 中已定义 `:root` 与 `[data-theme="dark"]` 变量、左线块（`.general-block`、`.mcp-base-block`）、选项行（`.general-option-row`）、端口（`.mcp-port-input-wrap`）、Tab（`.net-tabs`）、工具列表（`.mcp-tool-list`）。
- **可访问性 / 焦点 / 动效**：见 [ui-design.md](./ui-design.md)。

新增或改版页面时，优先复用上述组件类与变量，再按需微调，以保持整体工程师风格统一。
