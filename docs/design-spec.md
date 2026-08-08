# 前端设计规范（Design Spec）

本项目的桌面端遵循 [Vercel Geist](https://vercel.com/design.md) 设计系统：极简、高对比、开发者向界面。色彩克制，以灰阶层次与边框定义区域；蓝色仅用于链接、焦点与状态信号。

---

## 1. 设计方向

- **调性**：极简、高对比、工具感；像 Vercel Dashboard 或配置面板，而非消费级 App。
- **原则**：留白充足、层次靠灰阶与边框、主操作使用 ink（近黑）实心按钮；少用装饰性渐变与大阴影。
- **差异化**：等宽键名、端口/数值的 mono 输入；左线强调块用于设置分组。

---

## 2. 字体

| 用途 | 变量 | 字体栈 |
|------|------|--------|
| 正文 / 标题 | `--font-sans` | Geist Sans, Noto Sans SC, system-ui, sans-serif |
| 代码 / 键名 / 端口 | `--font-mono` | Geist Mono, Noto Sans SC, ui-monospace, monospace |

- 配置项键名、端口号、工具 ID 等使用 `font-family: var(--font-mono)`。
- 数字输入建议加 `font-variant-numeric: tabular-nums` 避免抖动。
- 正文默认 14px（`copy-14`），标题使用 semibold + 紧凑字距。

---

## 3. 色彩

Geist 灰阶按意图编号（100–1000），非单纯明度：

| 用途 | 浅色 | 说明 |
|------|------|------|
| 页面/卡片底 | `background-100` `#FFFFFF` | 主表面 |
| 次级表面 | `background-200` `#FAFAFA` | 仅用于轻微分隔 |
| 主文字 | `gray-1000` `#171717` | 标题、正文 |
| 次文字 | `gray-900` `#666666` | 说明、元数据 |
| 边框 | `gray-400` `#EBEBEB` | 默认边框 |
| 链接/焦点 | `blue-700` `#0066FF` | 链接、`--ring` |
| 错误 | `red-800` | 破坏性操作 |
| 成功/警告 | `green` / `amber` | 状态徽章 |

- **主按钮**：`gray-1000` 实心底 + `background-100` 文字（`bg-foreground text-background`）。
- **次按钮**：白底 + 半透明边框（`variant="outline"`）。
- **禁止**：紫色渐变、Dracula 配色、大面积 accent 色铺满。

### 深色主题（[design.dark.md](https://vercel.com/design.dark.md)）

| 用途 | 色值 | 说明 |
|------|------|------|
| 页面/卡片底 | `background-100` `#000000` | 主表面（纯黑画布） |
| 次级表面 | `background-200` `#171717` | 悬停、分隔，慎用 |
| 主文字 | `gray-1000` `#EDEDED` | 标题、正文 |
| 次文字 | `gray-900` `#A1A1A1` | 说明、元数据 |
| 边框 | `gray-400` `#333333` | 默认边框 |
| 链接 | `blue` `#0070F3` | 与浅色一致 |
| 焦点环 | `blue-900` `#47A8FF` | 双层环外圈 |
| 禁用 | `gray-100` 底 + `gray-700` 字 | 按钮/输入禁用态 |

- **主按钮**：`gray-1000` 实心底（`#EDEDED`）+ `background-100` 标签（`#000000`）— 即 `bg-foreground text-background`。
- **焦点环**：`box-shadow: 0 0 0 2px #000000, 0 0 0 4px #47A8FF`。
- **阴影**：1px 白色描边层（8% 透明度）+ 黑色扩散层，见 `src/index.css` 中 `.dark` 的 `--shadow-*`。
- **遮罩**：对话框/弹层 `bg-black/80`。

实现见 `src/index.css` 中 `.dark` 变量块。

---

## 4. 间距与圆角

- **间距**：4px 基准 — 4、8、12、16、24、32、40、64、96px；组内 8px、组间 16px、区块间 32–40px。
- **圆角**：日常控件 6px（`--radius: 0.375rem`）；菜单/弹层 12px（`rounded-xl`）；药丸/头像 9999px。
- **布局**：内容区最大宽度 1200px（`max-w-[75rem]`），两侧留白随断点增长。

### 4.1 动效与交互（Huashu × Geist）

开发者工具场景采用 **配方 B**（稳定心流 + 物理手感），配色仍用 Geist token：

| 类型 | 时长 | 缓动 | 用途 |
|------|------|------|------|
| 微交互 | 120–180ms | `expoOut` `cubic-bezier(0.16,1,0.3,1)` | 按钮按下、卡片悬停 |
| UI 过渡 | 280ms | `expoOut` | 页面进入、列表 stagger |
| Toggle | 200ms | `overshoot` `cubic-bezier(0.34,1.56,0.64,1)` | Switch 滑块 |

- **列表入场**：`StaggerList` 子项间隔 30ms，`translateY(10px) → 0` + opacity。
- **表格行入场**：`DataTableRow` / `ToolchainTableRow` 传入 `staggerIndex`（配合 `.stagger-item` + `staggerStyle()`）。
- **侧栏 / 设置导航**：`layoutId` 共享元素指示当前项（`AppSidebar`、`SettingsNav`）。
- **可点击卡片**：`.interactive-card` 悬停 `translateY(-2px)`，按下 `scale(0.99)`；仅用于可点击表面，不作装饰。
- **按钮**：`.press-feedback` 按下 `scale(0.98)`。
- **减少动效**：全局尊重 `prefers-reduced-motion`；token 见 `src/lib/motion-tokens.ts`。
- **避免**：全页均匀 fade-in、纯 opacity 无位移、linear / 默认 ease 过渡；**勿**再引入 `@formkit/auto-animate`，动态列表用 `motion/react` 的 `AnimatePresence`。

---

## 5. 阴影与焦点

- **卡片**：`0 2px 2px rgba(0,0,0,0.04)`（`--shadow-raised`）
- **弹出层**：`--shadow-popover`
- **对话框**：`--shadow-modal`
- **焦点环**：双层 — 2px 表面色间隙 + 2px 蓝色环（`.focus-geist`）

---

## 6. 组件模式

### 6.1 左线强调块（Block）

用于「通用设置」「MCP 基础」等成组配置：

- 容器：`border: 1px solid border`，`border-left: 3px solid foreground`。
- 圆角：`border-radius: 0 var(--radius-md) var(--radius-md) 0`。
- 标题：mono 小号，次文字色。

### 6.2 选项行（Option Row）

- 细边框 + 6px 圆角；选中时左侧竖线为 `foreground`，背景 `muted`。

### 6.3 端口 / 数值输入

- 宽度至少 `6.5ch`；mono + `tabular-nums`。
- 焦点用 `:focus-within` + `.focus-geist`。

### 6.4 Tab

- 底边线或 muted 底栏；激活态 `bg-foreground text-background`。

### 6.5 提示类文本（标题 + ?）

- `<abbr class="hint-trigger" title="…">?</abbr>`，样式见 `src/index.css`。

---

## 7. 避免（Don'ts）

- 不用 Inter、Roboto、Outfit 等泛用字体作主字体（已迁移至 Geist）。
- 不用紫色/粉色渐变或 Dracula 主题色。
- 不用无目的的装饰性动效（纯 fade、全页同时入场）；可点击元素的物理反馈见 §4.1。
- 不用 `background-200` 作通用填充（仅用于轻微分隔）。
- 状态不只靠颜色 — 配合图标或文字。

---

## 8. 与现有实现对应

- **样式入口**：`src/index.css`（Geist token、`.focus-geist`、`.hint-trigger`、`.interactive-card`、`.press-feedback`）。
- **动效**：`src/lib/motion-tokens.ts`、`src/components/layout/motion.tsx`。
- **UI 组件**：`src/components/ui/*`（shadcn + Geist 变体）。
- **可访问性**：见 [ui-design.md](./ui-design.md)。

新增或改版页面时，优先复用上述 token 与组件变体。

---

## 9. 平台范围（Windows Only）

本桌面端**仅官方支持 Windows 10/11**，不承诺 macOS / Linux 桌面体验。

| 维度 | 约定 |
|------|------|
| **构建产物** | `tauri.conf.json` → `bundle.targets`: `nsis`、`msi` |
| **窗口 chrome** | `decorations: false` + 自定义 `TitleBar`（Windows 风格最小化/最大化/关闭） |
| **凭据** | Windows Credential Manager（`src-tauri/src/secrets/`） |
| **PATH / 注册表** | 用户 PATH 治理、网络 profile 等假定 Win32 API |
| **非 Windows** | Rust 中部分命令为 stub；**不**为其它平台设计 UI 或窗口控件 |

前端与文档涉及平台时默认写「Windows」；勿为 macOS traffic lights 等增加分支，除非产品范围变更。

### 9.1 内容安全策略（CSP）

| 环境 | 配置 | 说明 |
|------|------|------|
| **开发** | `src-tauri/tauri.dev.conf.json` | 允许 Vite localhost、`unsafe-eval`（HMR） |
| **生产** | `src-tauri/tauri.conf.json` | 无 localhost；`script-src` 仅 `self` + `wasm-unsafe-eval`（PDF.js）；`connect-src` 保留 `https:`（页面自动化 LLM）与 Tauri `ipc`/`asset` 协议 |

本地开发请用 `npm run tauri:dev`，不要用未合并 dev CSP 的配置启动。
