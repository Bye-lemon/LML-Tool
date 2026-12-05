# refactor: 用 Fluent UI React v9 重构通用控件层（保留 Windows Fluent 架构）

> **已被 [2026-12-04-002](2026-12-04-002-refactor-ui-sdk-behavior-layer-plan.md) 取代。** 本文按 Fluent UI React v9 设计；用户确认目标 SDK 为 vercel-labs/ui（`@ui-sdk/react` + `@ui-sdk/core`），视觉仍由现有 Fluent CSS 负责。保留本文作为选型更正记录。

- 日期：2026-12-04
- 状态：设计稿，P0 未开始
- 范围：`src/` 通用控件、主题桥接、约定文档；不改 Rust、窗口壳、业务数据和路由
- 选型前提：本文把「他们开放的 UI SDK」理解为微软 Fluent UI React v9（`@fluentui/react-components`，2026-12 最新 9.75.3，MIT，peer React `<20`）。如果你指的是别的 SDK，第 4、5 节的实现映射要换；第 2、3、6、7 节的路径不变。

## 1. 目标

1. 把 `src/components/ui` 的底层从 Radix/shadcn 源码换成 Fluent UI React v9；业务页面仍只从适配层导入。
2. 改写两份约定文档，把「必须用 shadcn 风格组件」改成「必须用 Fluent UI React v9 适配层」。
3. 保持现有 Fluent Design 架构：原生 Mica、Windows 语义色、系统强调色、深浅主题、高对比度、字体栈、32/36px 热区、焦点环、动效与减少动效、标题栏与窗口按钮、文件拖拽与 Tauri 路径授权。
4. 保留领域专用实现：TanStack Table/Dice UI DataGrid、CodeMirror、Konva、TanStack Charts、Trace/正则 SVG、WorkbenchSplit、ObjectMenu、标题栏。

非目标：不重做页面信息架构；不把 WebView 控件说成 WinUI 原生控件；不迁移 Rust 或业务数据；不在本轮替换 TanStack/Dice UI/CodeMirror/Konva。

## 2. 现状基线（2026-12-04 实测）

| 项 | 数值 | 说明 |
| --- | --- | --- |
| 通用控件文件 | 52 个 | `src/components/ui/`：50 个 tsx、1 个 ts、1 个 css |
| 业务页面 | 106 个 | `src/pages/**` |
| 前端源码 | 638 个 TS/TSX | `src/**` |
| 直接 Radix 依赖 | 19 个包 | `package.json` 的 `@radix-ui/*`；另有 `@base-ui/react`、`@diceui/*` |
| 高频导入 | Button 161、Input 70、DataGrid 61、Label 51、NativeSelect 51、Card 49、Alert 45、Tooltip 33、Checkbox 31、Badge 28、Tabs 27、Dialog 26 | 导入处数，不是页面数 |
| 测试面 | 296 个 ts/tsx 测试文件 | 其中 40 个文件、48 处导入 `components/ui` |
| React 根 | 2 个 | `src/main.tsx`、`src/voice-overlay.tsx` |
| token | 222 行 + 928 行 | `src/styles/windows-theme.css`、`src/index.css`；Mica alpha 在 `.app-content` 内覆盖 CSS 变量 |
| CSP | `style-src 'self' 'unsafe-inline'` | CSP 允许 inline style，是 Griffel 运行时注入的前提；收紧 CSP 前需评估 |
| 现有约定 | 多处 | `AGENTS.md`、`docs/engineering-standards.md`、`docs/design-spec.md`、`docs/ui-component-maintenance.md`、`docs/framework-maintenance.md`、`docs/desktop-development.md`、`components.json` |

结论：这是一次**控件层重构**，不是页面重写。适配层是杠杆点；直接改 106 个页面会把风险和工期放大一个量级。

表中数字为 2026-12-04 的检索结果；P0 开工前重跑一次基线，避免文档与代码漂移。

## 3. 关键决策

| 编号 | 决策 | 理由 |
| --- | --- | --- |
| D1 | 保留 `src/components/ui` 作为唯一公共入口，内部换 Fluent | 业务页面 API 基本不变，52 个适配文件可逐个回滚；避免 106 页直接耦合 SDK |
| D2 | 两个 React 根各放一个 `FluentProvider` | 主窗口与语音浮窗都要有主题上下文；Provider 不能新增布局盒 |
| D3 | CSS 变量仍是颜色/材质唯一事实源，Fluent theme 的 token 值映射到 `var(--...)` | Mica 半透明、深色、`forced-colors`、系统强调色继续由现有 CSS 控制，不复制第二套调色板 |
| D4 | Tailwind 只负责外部布局；Fluent/Griffel 负责控件内部 | Griffel 原子样式预计不在 Tailwind 的 layer 内（以 P0 实测为准）；若确认如此，用 utility 覆盖会变成特异性/`!important` 战争 |
| D5 | 图标统一 Segoe Fluent Icons | 2026-12-05 已移除 Lucide；不引入第二套图标语言和包体 |
| D6 | DataGrid 保留 TanStack Table + Dice UI | 项目表格的虚拟化、列管理、筛选是领域能力，Fluent 没有等价替代；只换工具栏/单元格里的原子控件 |
| D7 | Toast 迁移到 Fluent `Toaster` | `src/lib/toast.ts` 保持调用面，页面不改；Phase 2 完成 |
| D8 | `@shadcn/react` 的 `message-scroller` 暂列例外 | 它是无样式行为包，不是 shadcn/ui 视觉层；Phase 4 再评估是否用 Fluent 组合或自研替换 |
| D9 | 文档分两步切换 | 迁移期先立「新增/重写必须走 Fluent」的规则；代码清退完成后再改「唯一选择」，避免文档说完成、代码还在混用 |

## 4. 目标架构

### 4.1 分层

```text
业务页面 106
  └─ src/components/ui/*        公共 API、Windows 语义、组合逻辑、兼容层
       ├─ @fluentui/react-components   控件与 Griffel 样式
       └─ appFluentTheme               Fluent token → var(--...)
            └─ src/styles/windows-theme.css   颜色、材质、高对比度、Mica
```

### 4.2 Provider 放置

```tsx
<NextThemesProvider ...>
  <ThemeBridge />
  <AppFluentProvider>        // FluentProvider theme={appFluentTheme(mode)}
    <AppThemeContextProvider>{children}</AppThemeContextProvider>
  </AppFluentProvider>
</NextThemesProvider>
```

- `src/main.tsx` 与 `src/voice-overlay.tsx` 各自包裹；语音浮窗不要依赖主窗口的 Provider。
- `FluentProvider` 默认渲染一个 div。先在 spike 验证 `style={{ display: "contents" }}`；若 theme/dir/portal 行为异常，改用不改变 `AppLayout` 的 `h-dvh flex` 结构的透明包装。
- `Toaster` 放在 Provider 内、`AppLayout` 旁；语音浮窗若不需要 toast 就不放。

### 4.3 token 桥

`appFluentTheme(mode)` 以 `webLightTheme` / `webDarkTheme` 为底，覆盖组件实际使用的高频 token。覆盖值直接写 CSS 变量字符串，例如：

| Fluent token | 值 |
| --- | --- |
| `fontFamilyBase` | `var(--font-sans)` |
| `fontFamilyMonospace` | `var(--font-mono)` |
| `colorNeutralForeground1` | `var(--foreground)` |
| `colorNeutralForeground2` / `3` | `var(--muted-foreground)` |
| `colorNeutralBackground1` | `var(--card)` |
| `colorNeutralBackground2` | `var(--background)` |
| `colorNeutralBackground3` | `var(--muted)` |
| `colorNeutralBackground1Hover` | `var(--control-hover)` |
| `colorNeutralBackground1Pressed` | `var(--control-pressed)` |
| `colorNeutralStroke1` / `2` | `var(--border)` |
| `colorNeutralStrokeAccessible` | `var(--input)` |
| `colorBrandBackground` | `var(--primary)` |
| `colorBrandBackgroundHover` | `var(--primary-hover)` |
| `colorBrandBackgroundPressed` | `var(--primary-pressed)` |
| `colorNeutralForegroundOnBrand` | `var(--primary-foreground)` |
| `colorBrandForeground1` | `var(--link)` |
| `colorStrokeFocus1` / `2` | `var(--focus-inner)` / `var(--ring)` |
| `colorPaletteRedBackground3` | `var(--destructive)` |
| `colorPaletteGreenForeground1` | `var(--success)` |
| `colorPaletteMarigoldForeground1` | `var(--warning)` |
| `borderRadiusMedium` / `Large` | `var(--radius)` / `calc(var(--radius) + 4px)` |
| `shadow4` / `8` / `16` / `64` | `var(--shadow-raised)` / `popover` / `modal` |

这样做的收益：

- Mica 打开时，`.app-content` 把 `--card` 改成半透明值；Fluent 组件在同一个 DOM 作用域内读取 `var(--card)`，自动透出材质，不需要为 Fluent 再写一套透明逻辑。
- 深色、`forced-colors: active`、关闭透明效果都继续由 `windows-theme.css` 的变量覆盖控制。
- Portal 到 `body` 的 Dialog/Menu 使用 `:root` 的实色变量，符合现有「浮层不继承主面板材质」的约定。

待 spike 验证：Fluent 内部是否有组件把 token 当 JS 颜色值参与计算（而不是直接输出 CSS）。若有，退回 `getComputedStyle` 读取变量再构造 theme，或在主题变更时重建；只对出问题的 token 做例外。

### 4.4 样式所有权

- 外部布局、间距、网格、响应式：Tailwind。
- 控件内部颜色、边框、字号、状态、焦点：Fluent props、`appFluentTheme`、Griffel `makeStyles`。
- 业务页面不要用 `className="bg-* text-*"` 覆盖 Fluent 控件内部；需要项目变体时，在适配层提供命名变体。
- `.windows-flyout` 的毛玻璃要挂到 `MenuPopover`、`PopoverSurface`、`DialogSurface` 上；如果类名特异性不足，用 Griffel 生成带组件类名的规则，不使用 `!important` 堆叠。
- `cn()` 保留给布局与项目自有元素；CVA 只在非 Fluent 的项目组件上保留，Phase 4 再评估。

## 5. 组件映射

| 现入口 | Fluent UI React v9 | 迁移要点 |
| --- | --- | --- |
| `Button` | `Button` + `Tooltip` | `variant` 映射 `appearance`；`size=icon` 映射方形 36px；`destructive` 没有原生外观，用命名变体；`asChild` 保留兼容 |
| `Input` | `Input` | `size`/`appearance`/`contentBefore` 映射；错误态由 `Field` 负责 |
| `Textarea` | `Textarea` | 默认 `resize="none"`，保留现有有界输入区 |
| `Label` / `Field` | `Field` | `label`、`validationMessage`、`hint`、`validationState`；保留项目 `Field` API |
| `Checkbox` | `Checkbox` | `onChange` 取 `data.checked`；保留 indeterminate |
| `Switch` | `Switch` | `onChange` 取 `data.checked`；保留标签与方向键 |
| `RadioGroup` | `RadioGroup` + `Radio` | `onChange` 取 `data.value`；回归方向键「焦点即选中」 |
| `Slider` | `Slider` | `onChange` 取 `data.value`；包装层继续接受 0–100 |
| `Progress` | `ProgressBar` | 包装层把 0–100 转成 0–1 |
| `Spinner` | `Spinner` | 尺寸与 `label` 映射 |
| `Badge` | `Badge` | `variant` 映射 `appearance`/`color`；保留语义色 |
| `Card` | `Card` | 非交互卡片 `focusMode="none"`；`appearance` 映射现有 `fluent-card` |
| `Separator` | `Divider` | `vertical` 映射 |
| `Skeleton` | `Skeleton` / `SkeletonItem` | 保留现有加载布局 |
| `Tooltip` | `Tooltip` | `content` + `relationship`；移除全局 `TooltipProvider` |
| `Popover` | `Popover` / `PopoverTrigger` / `PopoverSurface` | 毛玻璃与碰撞边距在 spike 核对 |
| `DropdownMenu` | `Menu` / `MenuTrigger` / `MenuPopover` / `MenuList` / `MenuItem` | 组合式 API 改由适配层吸收 |
| `Dialog` | `Dialog` / `DialogSurface` / `DialogBody` / `DialogTitle` / `DialogContent` / `DialogActions` | 注意：shadcn 的 `DialogContent` 是「面板」，Fluent 的 `DialogContent` 是「描述」；适配层必须自己消化这个同名冲突 |
| `AlertDialog` | `Dialog modalType="alert"` | 保留 `role=alertdialog` 与破坏性确认流程 |
| `Tabs` | `TabList` / `Tab` | Fluent 的 Tab 面板关联方式与 Radix `TabsContent` 不同；项目保留面板容器；`onTabSelect` 包装成 `onValueChange` |
| `Select` | `Dropdown` / `Combobox` | 复杂列表用 Fluent；简单选择继续 `NativeSelect` 原生语义 |
| `Drawer` / `Sheet` | `OverlayDrawer` | `position`、`modalType`、焦点恢复 |
| `Breadcrumb` | `Breadcrumb` / `BreadcrumbItem` / `BreadcrumbButton` / `BreadcrumbDivider` | 保留当前路由语义 |
| `Collapsible` | `Accordion` / `AccordionItem` / `AccordionHeader` / `AccordionPanel` | 仅 3 处使用；若 API 不划算可保留轻量实现 |
| `Toggle` / `ToggleGroup` | `ToggleButton` / `Toolbar` + `ToolbarToggleButton` | 保留 `aria-pressed` 与键盘行为 |
| `ScrollArea` | 保留项目滚动区 | Fluent 没有稳定的等价滚动区组件；继续用现有滚动条与命中区 |
| `Command` | `cmdk` + Fluent 表面，或 `Combobox` | Phase 2 决定；先不扩大范围 |
| `Table` | `Table` / `TableHeader` / `TableRow` / `TableCell` | 只 1 处；保留语义表 |
| `Toast` | `Toaster` + `useToastController` | `src/lib/toast.ts` 适配，页面调用不变 |
| `FileDropzone` | Fluent `Button` + `Input` | 点击、键盘、拖拽、Tauri 路径授权全部保留 |
| `DataGrid` | 保留 TanStack/Dice，内部原子换 Fluent | 61 处导入，不动 API；只换工具栏、复选框、输入、按钮 |
| `WorkbenchSplit` / `ObjectMenu` / `Stepper` / `Sortable` / `CodeHighlight` / `MessageScroller` | 保留 | 布局、Dice UI、代码高亮、消息滚动是领域能力；按需换内部原子 |
| `TitleBar` / `Sidebar` | 保留 | 窗口按钮、Snap、原生命中区不属于通用控件 SDK |

### 5.1 API 断点（需要 codemod 或兼容层）

| 断点 | 影响面 | 处理 |
| --- | --- | --- |
| `Button asChild` | 48 处、29 个文件 | 适配层保留 `asChild`（cloneElement + className/ref 合并）；Phase 4 再决定是否改 `as` 或组合 `<Link>` |
| `Select` 组合式 API | 18 个文件 | 新 API `<Select options value onValueChange>`；codemod，保留 `NativeSelect` |
| `Tabs` 受控 API | 27 个文件 | 适配层保留 `value/onValueChange`，内部接 `selectedValue/onTabSelect` |
| `Dialog` 结构 | 26 个文件 | 适配层保留 shadcn 组合 API；`DialogContent` 命名冲突单独消化 |
| `Tooltip` 组合 | 33 个文件 | 适配层保留 `content` 用法；删除 Radix Provider |
| `Progress` 数值 | 12 个文件 | 0–100 → 0–1 在包装层完成 |
| Toast 命令式 | `toast.ts` + 调用方 | `toast.ts` 换成 `useToastController` 适配，页面不改 |
| `NativeSelect` | 51 个文件 | 不迁移，保留原生 `<select>` 语义 |

## 6. 分阶段路径

### P0 试点（3–5 人日）

范围：主题桥 + Provider + `Button`、`Input`、`Field`、`Dialog`、`Menu`、`Tooltip`；一个 DEV-only UI Lab 路由（不进侧栏、不进生产导航）。

产出：

- `appFluentTheme`、`FluentProvider` 接入两个 React 根。
- UI Lab 覆盖浅色/深色/高对比度、Mica 开/关、500×480 与 1280×720、键盘 Tab/Escape/焦点恢复。
- `docs/audits/fluent-ui-sdk-spike-2026-12-xx.md`：截图、包体、失败点、结论。

退出条件（任一不满足就停下来改方案）：

- CSS 变量主题在 6 个试点控件上成立，没有必须用 `!important` 的覆盖。
- `FluentProvider` 不改变现有布局；Dialog/Menu 的 portal、焦点、Escape 行为可接受。
- 浅色/深色/高对比度与 Mica 材质没有肉眼可见的错色或透明叠层。
- `npm run typecheck`、`npm run lint:ci`、试点测试、`npm run build` 通过；记录 bundle 基线。
- React 19.3 + React Compiler 无阻断问题。

### P1 原子控件（10–15 人日）

范围：Button、Input、Textarea、Field、Label、Checkbox、Switch、RadioGroup、Slider、Progress、Spinner、Badge、Card、Separator、Skeleton、Tooltip、Toggle/ToggleGroup、Breadcrumb、FileDropzone 内部。

产出：适配层公共 API 不破；`asChild` 兼容；组件契约测试（焦点、禁用、键盘、错误态、高对比度）。

退出条件：`src/components/ui` 之外没有新增直接 Radix 导入；20 个代表页面浅/深/高对比度走查通过；相关测试更新并通过。

### P2 浮层、集合与表单（10–15 人日）

范围：Dialog、AlertDialog、Menu、Popover、Tabs、Select/Dropdown、Combobox、Command、Drawer/Sheet、Toast、Table、DataGrid 内部、Form/Field、ObjectMenu。

产出：焦点陷阱、portal、Escape、焦点恢复、读屏名称、Toast 队列、表格选择与工具栏行为。

退出条件：40 个代表页面与全部浮层交互走查；`DataGrid` 的 61 个消费页不因内部替换出现列宽/选择/虚拟化回归；bundle 的 Fluent vendor chunk 在预算内。

### P3 页面清扫（15–25 人日）

按领域分批：设置、工作台/首页、资产/模型、工具链/系统、NLP、视觉、Agent/Skills、其余。

每批：清掉页面直接 Radix、裸 `windows-*` 控件类、重复的手写控件；把例外登记到本文；跑该领域的定向测试与截图。

退出条件：`src/` 无直接 Radix 导入；`MaterialColorPicker`、`LabModeTabs` 两处页面级组件在本阶段一并去处；全部页面 smoke；500×480 与 2560×1600 无横向溢出；键盘走查通过。

### P4 清退与文档（3–5 人日）

范围：删除 19 个 `@radix-ui/*` 直接依赖、`vaul`、`sonner`、`components.json`；评估 `cmdk`、CVA、`@shadcn/react`；删除死 CSS；更新全部约定文档。

退出条件：`npm test`、`typecheck`、`lint:ci`、`lint:compiler`、`format:check`、`build` 通过；原生 Tauri 安装版验收；文档无现行 shadcn/Radix 表述。

## 7. 两份 MD 的改法与切换时机

你说的「俩 MD」，我按 **`AGENTS.md` + `docs/engineering-standards.md`** 理解；`docs/design-spec.md` 是 UI 派生规范，必须同步。

### 7.1 迁移期（P0 开始即可提交）

`AGENTS.md` 的技术选型条目后新增：

> 通用 UI 以微软 Fluent UI React v9（`@fluentui/react-components`）为唯一带样式的控件 SDK；业务页面只从 `src/components/ui/` 导入，不直接引用 SDK 组件、Griffel 样式或 Radix/shadcn 源码。迁移期新增与重写控件必须走适配层；Radix/shadcn 仅作为待清退存量，禁止新增。

`AGENTS.md` 的文件导入条目把「项目 shadcn `Button` + `Input` 组合」改为「项目 Fluent 适配层 `Button` + `Input` 组合」。

`docs/engineering-standards.md` 的默认技术表：

- 「通用 UI」行改为：**Fluent UI React v9 适配层**；入口 `@fluentui/react-components` + `src/components/ui/`；业务页面只导入项目控件。
- 「样式与主题」行改为：**Tailwind 布局 + Fluent 语义 token + Fluent theme 桥**；颜色仍以 `src/styles/windows-theme.css` 为准。
- 「控件」段新增：控件内部由 Fluent/Griffel 负责；Tailwind 只用于外部布局，不在业务页覆盖控件内部状态样式。
- `NativeSelect` 说明里的「单选可见部分已使用 Radix」改为「单选可见部分已使用 Fluent Dropdown」。

### 7.2 完成态（P4 合并后）

- 技术表不再出现「shadcn / Radix」；写成「Fluent UI React v9 适配层」。
- 删除「更新 Radix 源码」类流程；改为升级 `@fluentui/react-components`、跑组件契约测试、对比 portal/focus 行为。
- `components.json` 删除；文档索引不再引用 shadcn 审计作为现行规范（历史审计保留日期语境）。

### 7.3 派生文档同步

| 文档 | 改动 | 时机 |
| --- | --- | --- |
| `docs/design-spec.md` | §8 `UI 组件` 改 Fluent 适配层；§6.6 的 `NativeSelect`/`Select` 说明改为 Fluent Dropdown 兼容入口；FileDropzone 改 Fluent Button/Input；滚动条说明去 Radix；§9.1 增加 Griffel inline style 与 CSP 的关系 | P0/P1 |
| `docs/ui-component-maintenance.md` | 首段与「上游更新步骤」改成 Fluent 包升级；ObjectMenu 的 Radix 说明改 Fluent Menu | P0 |
| `docs/framework-maintenance.md` | 「shadcn 与上游组件更新」改为「Fluent UI React 与上游组件更新」 | P4 |
| `docs/desktop-development.md` | 技术栈与目录说明去 shadcn/ui | P1 |
| `README.md` | 如出现技术栈描述则同步；当前主要是设计规范链接 | P4 |
| `docs/audits/**`、`docs/plans/2026-06-*` | 历史记录不改，保留日期语境 | 不适用 |

## 8. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| Fluent 内部把 token 当 JS 颜色计算 | 主题桥部分失效 | P0 逐组件验证；出问题的 token 改 `getComputedStyle` 解析，不整体回退 |
| Griffel 未分层，压过 Tailwind | 业务页覆盖失效或出现 `!important` | 执行 D4 样式边界；覆盖需求走 `makeStyles`/项目变体 |
| `FluentProvider` 增加布局盒 | `h-dvh flex` 布局错位 | P0 验证 `display: contents` 或透明包装；两个根都测 |
| 浮层毛玻璃与 Fluent 默认表面叠加 | 菜单/弹层变实色或出现双层底色 | P0 用 `MenuPopover`/`PopoverSurface`/`DialogSurface` 实测；必要时 Griffel 规则 |
| React 19.3 / React Compiler | 构建或运行时告警 | peer 支持 `<20`；P0 跑 typecheck/build/关键测试；不在 node_modules 上开 Compiler |
| 包体与启动 | Tauri 冷启动变慢 | Fluent 与 Griffel 单独 vendor chunk；记录基线，设净增预算；按需拆非高频组件 |
| 测试语义变化 | 40 个测试文件、48 处导入可能失败 | 为每个适配控件补契约测试；只改断言不改行为；按组件批次跑 |
| 键盘/读屏/高对比度回归 | Windows 桌面可访问性下降 | 组件清单逐项验收；Narrator、强制色、200% 缩放；不能用浏览器截图代替原生验收 |
| 106 页视觉回归 | 长尾页面漏改 | 按领域分批清扫；适配层减少页面改动；截图留证 |
| 依赖清退不彻底 | lockfile 仍有 Radix | 区分「直接依赖」与「传递依赖」；`cmdk`/`vaul` 若保留会带入传递依赖，Phase 4 明确取舍 |
| 文档先行 | 代码未迁移却宣布完成 | 执行 D9 两步切换；完成态只在 P4 合并后写 |

## 9. 验收

### 9.1 每阶段命令

```powershell
npm run typecheck
npm run lint:ci
npm run lint:compiler
npm run format:check
npm test
npm run build
```

UI/状态/数据层改动按影响补跑定向测试；文档改动只检查链接、格式和源码描述，不重跑全量测试。

### 9.2 视觉与交互矩阵

| 维度 | 必测 |
| --- | --- |
| 主题 | 浅色、深色、高对比度 |
| 材质 | Mica 开、Mica 关、减少透明、节电模式 |
| 尺寸 | 500×480、1280×720、2560×1600；125%/150%/200% 缩放 |
| 输入 | 纯键盘、Tab 顺序、Escape、焦点恢复、方向键、空格/Enter |
| 状态 | 默认、悬停、按下、聚焦、禁用、加载、错误、只读 |
| 读屏 | Dialog 标题/描述、菜单项名称、表格行列、Toast 播报 |

### 9.3 原生验收

浏览器预览不能证明 Mica、DPI、高对比度、Narrator、Tauri 文件拖拽和原生窗口按钮。P4 必须用安装版或 `npm run tauri:dev` 在 Windows 上验收，并记录未覆盖项。

### 9.4 包体与依赖

- 记录 P0 基线与每阶段 `dist/assets` 的 Fluent vendor chunk 大小；设计目标先定「主 chunk 不增大、vendor 净增不超过基线 15%」，实际以测量为准。
- Phase 4 跑依赖审计：直接 `@radix-ui/*` 为 0；若保留 `cmdk`/`vaul`，在文档中写明其传递依赖。

## 10. 工作量与并行

| 阶段 | 人日 | 可并行 |
| --- | --- | --- |
| P0 试点 | 3–5 | 否，阻塞后续 |
| P1 原子控件 | 10–15 | W2 内部可按组件拆 |
| P2 浮层/集合/表单 | 10–15 | W3、W4 可并行 |
| P3 页面清扫 | 15–25 | 按领域并行 |
| P4 清退与文档 | 3–5 | 部分并行 |
| 合计 | 约 45–65 人日 | 单人 9–13 周；2–3 条工作流 5–7 周 |

工作流：

- W1 主题/Provider（阻塞）→ W2 原子 → W3 浮层 + W4 集合/表单（并行）→ W5 页面清扫（并行）→ W6 清退/文档。
- 写作用域按 `src/components/ui/<组件>.tsx`、`src/styles/*`、`docs/*` 拆分；同一文件不要两个代理同时改。

## 11. 下一步

1. 确认选型与「俩 MD」的指代；如果 SDK 不是 Fluent UI React，先改第 4、5 节再开工。
2. 建 P0 分支与 DEV-only UI Lab；记录当前 `npm run build` 的 bundle 基线。
3. 按 P0 退出条件做 spike，把截图、失败点和结论写进 `docs/audits/fluent-ui-sdk-spike-2026-12-xx.md`。
4. Go 之后先提交迁移期文档规则，再进入 P1；No-go 则回到本文改架构，不在业务页硬推。

## 附录：高频组件导入（用于排批次）

| 组件 | 导入处 | 组件 | 导入处 |
| --- | --- | --- | --- |
| Button | 161 | Tooltip | 33 |
| Input | 70 | Checkbox | 31 |
| DataGrid | 61 | Badge | 28 |
| Label | 51 | Tabs | 27 |
| NativeSelect | 51 | Dialog | 26 |
| Card | 49 | Spinner | 24 |
| Alert | 45 | Textarea | 19 |
| Select | 18 | Switch | 16 |
| Progress | 12 | FileDropzone | 11 |
| Form | 11 | AlertDialog | 9 |

数据来自 2026-12-04 的 `@/components/ui/*` 导入检索；导入处数不等于页面数，用于判断批次顺序，不作为工期承诺。
