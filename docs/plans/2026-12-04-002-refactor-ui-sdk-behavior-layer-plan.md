# refactor: 用 UI SDK 重构行为层（保留 Fluent Design）

- 日期：2026-12-04
- 状态：已实施（P0–P4；2026-12-05），纯前端验收已完成；原生 Tauri 窗口实机复核由用户可选执行
- 目标 SDK：[vercel-labs/ui](https://github.com/vercel-labs/ui)，即 `@ui-sdk/react` + `@ui-sdk/core`，当前 `0.1.0-beta.24`，Apache-2.0，要求 React 19+
- 范围：`src/components/ui` 的行为层、状态属性、浮层与测试基建；不改 Rust、窗口壳、业务数据和路由
- 视觉前提：**这次不换设计语言**。`windows-theme.css`、Mica、Windows 语义色、字体、动效、标题栏、32/36px 热区全部保留；UI SDK 只提供无样式的行为与 ARIA。

## 1. 目标与非目标

### 目标

1. 把 `src/components/ui` 里 Radix/shadcn 的行为换成 UI SDK 的 parts；业务页面仍只从适配层导入。
2. 改写两份约定文档，把「必须用 shadcn 风格组件」改成「行为层用 UI SDK，视觉层用现有 Fluent CSS」。
3. 保持 Fluent Design 架构不变：Mica、深浅主题、高对比度、系统强调色、字体栈、焦点环、动效与减少动效、标题栏、文件拖拽与 Tauri 路径授权。
4. 保留领域实现：TanStack Table/Dice UI DataGrid、CodeMirror、Konva、TanStack Charts、Trace/正则 SVG、WorkbenchSplit、TitleBar。

### 非目标

- 不引入 `@ui-sdk/core/web.css` 的默认视觉，不做 Vercel 风格换肤。
- 不重做页面信息架构、配色和组件外观。
- 不替换 TanStack、Dice UI、CodeMirror、Konva、图表与窗口壳。
- 不把这次工作说成“视觉重构”；它是一次**行为层重构**。

## 2. 现状基线（2026-12-04 实测）

| 项 | 数值 | 说明 |
| --- | --- | --- |
| 通用控件文件 | 52 个 | `src/components/ui/`：50 个 tsx、1 个 ts、1 个 css |
| 业务页面 | 106 个 | `src/pages/**` |
| 前端源码 | 638 个 TS/TSX | `src/**` |
| 直接 Radix 依赖 | 19 个包 | `package.json` 的 `@radix-ui/*` |
| 高频导入 | Button 161、Input 70、DataGrid 61、Label 51、NativeSelect 51、Card 49、Alert 45、Tooltip 33、Checkbox 31、Badge 28、Tabs 27、Dialog 26 | 导入处数，不是页面数 |
| `asChild` | 48 处、29 个文件 | 迁移到 UI SDK 的 `render`，或由适配层兼容 |
| 测试面 | 296 个 ts/tsx 测试文件 | 其中 40 个文件、48 处导入 `components/ui` |
| React 根 | 2 个 | `src/main.tsx`、`src/voice-overlay.tsx` |
| 主题 | `windows-theme.css` + `index.css` | CSS 变量 + Mica alpha + `forced-colors`；本次不动 |
| 现有浮层 | Radix Portal | 迁到浏览器 top layer 后，DOM 仍在原位，选择器与事件冒泡都会变 |
| CSP | `style-src 'self' 'unsafe-inline'` | UI SDK 运行时注入 CSS 可用；收紧前看 `docs/design-spec.md` §9.1 |

UI SDK 的选型事实：

- 它是 **behavior library**，不是带样式的组件库；组件由 parts 组成，视觉由应用自己的 CSS/Tailwind 提供。
- 没有 Provider、没有 Portal、没有根入口；每个组件从 `@ui-sdk/react/<component>` 单独导入。
- 浮层使用浏览器 top layer，内容**原地渲染**，不再挂到 `body`。
- 用 `render` 替换元素，用 `data-slot`、`data-open`、`data-pressed`、`data-starting-style` 等属性做样式与动画。
- 当前是 beta；仓库 2026-10 才创建，API 与缺陷都还在快速变化。

## 3. 关键决策

| 编号 | 决策 | 理由 |
| --- | --- | --- |
| D1 | 保留 `src/components/ui` 作为唯一公共入口，内部换 UI SDK | 业务页面 API 基本不变；52 个适配文件可逐个回滚；避免 106 页直接耦合 beta SDK |
| D2 | 视觉层完全不动，只加 `@ui-sdk/core/layer.css` | 这是「保持 Fluent Design」的硬约束；UI SDK 的无样式 parts 正好交给现有 Tailwind/Windows token 渲染 |
| D3 | 不引入 `@ui-sdk/core/web.css` | 它是默认视觉；引入会把 Fluent 外观冲掉，并和现有 Tailwind 分层打架 |
| D4 | 用 top layer 替代 Radix Portal | UI SDK 的设计如此；需要重新核对 CSS 变量、父级选择器、事件冒泡与 z-index |
| D5 | 用 `render` 替代 `asChild`，适配层先做兼容 | 48 处 `asChild` 不必一次改完；包装层把 child 转成 `render`，P4 再决定是否收敛 |
| D6 | 状态属性从 `data-[state=...]` 迁到 `data-open`/`data-checked`/`data-side` 等 | UI SDK 的样式契约是 `data-*`；逐组件按官方 Styling 表映射，不猜 |
| D7 | 固定 `0.1.0-beta.24`，不使用 `^`，不自动升级 | beta 阶段 API 可能变；锁版本 + 适配层是唯一可控的隔离方式 |
| D8 | DataGrid、CodeMirror、Konva、Charts、TitleBar 保留 | 这些是领域能力或窗口壳，不属于通用行为层；Fluent 视觉继续复用 |
| D9 | 文档分两步切换，并在 AGENTS.md 加 UI SDK 文档指针 | 迁移期禁止新增 Radix；完成态再宣布唯一选择；agent 先读包内 docs |
| D10 | `OverlayHost` 是唯一新的全局挂载 | toast/confirm 需要它；它不是 Provider，不改变主题或组件树 |

## 4. 目标架构

### 4.1 分层

```text
业务页面 106
  └─ src/components/ui/*        公共 API、Fluent 类名、Windows 语义、组合逻辑
       └─ @ui-sdk/react/<component>   行为、ARIA、焦点、键盘、top layer
            └─ @ui-sdk/core           框架无关的行为核心

样式（完全不变）
  └─ Tailwind + src/styles/windows-theme.css + src/index.css
       ├─ Mica alpha / forced-colors / 深浅主题
       └─ focus-windows / press-feedback / windows-flyout
```

没有 `FluentProvider`、没有主题桥、没有第二套颜色。UI SDK 的 parts 接收 `className`，直接套现有的 `.windows-*`、Tailwind 和 `data-*` 变体。

### 4.2 全局接入只有三件事

1. `src/index.css` 第一行加 `@import "@ui-sdk/core/layer.css";`，放在 `@import "tailwindcss";` 之前。它负责关闭浮层时的隐藏、遮罩、去掉浏览器默认的 popover 边框等；不加会出现“关不掉的浮层”。
2. 主窗口根部挂一次 `<OverlayHost />`（`@ui-sdk/react/overlays`），供 `toast()` / `confirm()` 使用；语音浮窗需要 toast 时再挂。
3. 不引 `web.css`、不加 Provider、不改主题入口。

### 4.3 top layer 的约束

- 浮层内容在 DOM 里仍在原位置，只是被提升到 top layer。CSS 变量仍会继承，`.windows-flyout`、Mica、`forced-colors` 仍能命中。
- 父级的 `> *`、`space-y-*`、`divide-y`、`*:` 也会命中打开的浮层；页面里有浮层的容器要改成 `> :not([popover])`，或用 `container` 渲染到别处。
- 浮层内的事件会沿原 DOM 冒泡；包住浮层的可点击卡片/链接会收到里面的点击。现有 `ObjectMenu`、表格行操作、卡片入口要重点回归。
- 关闭动画使用 `data-starting-style` / `data-ending-style`，不再用 Radix 的 `data-[state=open]`；内容会保留到退出动画结束。
- WebView2 与 jsdom 都要单独验证 top layer；jsdom 很可能需要 polyfill 或改浏览器测试。

## 5. 组件映射

| 现入口 | UI SDK parts | 迁移要点 |
| --- | --- | --- |
| `Button` | `Button` | `render` 替代 `asChild`；Promise `onClick` 自带 pending/防重复；保留 `tooltip` 组合 |
| `Input` | `Input` | 保留项目尺寸、错误态、`aria-invalid`；className 直接套 |
| `Textarea` | `Textarea` | 保留 `resize="none"` 与有界输入区 |
| `Label` | `Label` | 保留 `htmlFor` 关联 |
| `Field` / `Form` | `Field` / `FieldLabel` / `FieldControl` / `FieldDescription` / `FieldError` / `FieldSet` / `FieldGroup` | 保留项目 `Field` API；TanStack Form 状态仍在页面/表单层 |
| `Checkbox` | `Checkbox` / `CheckboxIndicator` / `CheckboxGroup` | root 是 button，内部自带隐藏原生 input；保留 indeterminate |
| `Switch` | `Switch` / `SwitchThumb` | 保留标签与方向键语义 |
| `RadioGroup` | `RadioGroup` / `Radio` / `RadioIndicator` | 保留方向键「焦点即选中」与原生 input |
| `Slider` | `Slider` / `SliderControl` / `SliderTrack` / `SliderIndicator` / `SliderThumb` / `SliderValue` | 保留 0–100 外部契约，内部按 SDK 值映射 |
| `Progress` | `Progress` / `ProgressTrack` / `ProgressIndicator` | 保留百分比显示与 indeterminate 表达 |
| `Tooltip` | `Tooltip` / `TooltipTrigger` / `TooltipContent` / `TooltipArrow` | 删除全局 `TooltipProvider`；保留 400ms 延迟与键盘聚焦 |
| `Popover` | `Popover` / `PopoverTrigger` / `PopoverContent` / `PopoverClose` | 毛玻璃类挂到 `PopoverContent`；核对碰撞边距 |
| `DropdownMenu` | `Menu` / `MenuTrigger` / `MenuContent` / `MenuItem` / `MenuSeparator` / `MenuSub` / `MenuSubTrigger` / `MenuSubContent` | 组合式 API 改由适配层吸收；`ObjectMenu` 用 `MenuContextTrigger` |
| `Dialog` | `Dialog` / `DialogTrigger` / `DialogBackdrop` / `DialogContent` / `DialogTitle` / `DialogDescription` / `DialogClose` | `DialogOverlay` → `DialogBackdrop`；`DialogContent` 仍是面板；关闭动画改 `data-ending-style` |
| `AlertDialog` | `AlertDialog` / `AlertDialogContent` / … 或 `confirm()` | 破坏性确认保留影响范围说明；`confirm()` 可直接替代部分 `useModals` 流程 |
| `Tabs` | `Tabs` / `TabsList` / `TabsTab` / `TabsPanel` / `TabsIndicator` | `TabsTrigger` → `TabsTab`，`TabsContent` → `TabsPanel`；`onValueChange` 基本同名 |
| `Select` | `Select` / `SelectTrigger` / `SelectValue` / `SelectContent` / `SelectItem` / `SelectGroup` / `SelectLabel` / `SelectSeparator` / `SelectItemIndicator` | 与 shadcn 组合最接近的一组；仍需逐项对 props |
| `Combobox` | `Combobox` / … | 可评估替换 Dice UI combobox；先不动 DataGrid 内部 |
| `Command` | `Command` / `CommandInput` / `CommandList` / `CommandItem` / `CommandEmpty` / `CommandGroup` / `CommandSeparator` / `CommandShortcut` | 可直接替换 `cmdk`，CommandPalette 是首个试点 |
| `Drawer` / `Sheet` | `Drawer` / `DrawerTrigger` / `DrawerBackdrop` / `DrawerContent` / `DrawerTitle` / `DrawerDescription` / `DrawerClose` / `DrawerOutlet` | 可删除 `vaul`；保留右侧栏/窄屏抽屉行为 |
| `Accordion` / `Collapsible` | `Accordion` / `AccordionItem` / `AccordionHeader` / `AccordionTrigger` / `AccordionPanel`；或 `Collapsible` | 仅 3 处使用；按 API 成本选 |
| `Toggle` / `ToggleGroup` | `Toggle`；`Toolbar` / `SegmentedControl` | 保留 `aria-pressed` 与键盘行为 |
| `ScrollArea` | `ScrollArea` / `ScrollAreaViewport` / `ScrollAreaContent` / `ScrollAreaScrollbar` / `ScrollAreaThumb` / `ScrollAreaCorner` | 可替换 Radix 滚动区；保留 `fluentOverlay` 外观 |
| `Separator` | `Separator` | 直接替换 |
| `Toast` | `OverlayHost` + `toast` / `Toaster` / `Toast` / `ToastTitle` / `ToastDescription` / `ToastAction` / `ToastClose` | `src/lib/toast.ts` 保持调用面；删除 `sonner` |
| `FileDropzone` | `FileInput` 或现有 File 逻辑 | 点击/键盘/拖拽/Tauri 路径授权不变；HTML File 不等于磁盘路径 |
| `WorkbenchSplit` | `Resizable` / `ResizablePanel` / `ResizableHandle` | 评估用 SDK 的存储键与键盘行为替换内部拖拽；保留 F6/ARIA/比例持久化契约 |
| `ObjectMenu` | `Menu` + `MenuContextTrigger` | 左键/右键/菜单键/Shift+F10 同一组操作；文本原生右键不拦截 |
| `DataGrid` | 保留 TanStack/Dice，内部原子换 UI SDK | 61 处导入不动 API；只换工具栏/单元格里的按钮、复选框、Select |
| `Badge` / `Card` / `Skeleton` / `Spinner` / `Breadcrumb` / `Table` / `PathDisplay` / `CodeHighlight` / `Trace` / `ShellIcon` / `MessageScroller` / `TitleBar` / `Sidebar` | 保留 | UI SDK 没有对应行为或属于领域/视觉实现；不强行替换 |
| `NativeSelect` | 保留原生，或后续用 UI SDK Select | 51 处导入，先保原生 `<select>` 语义；复杂列表用项目 `Select` |

### 5.1 明确不做的替换

- 不把 `Badge`、`Card`、`Skeleton`、`Spinner` 换成“SDK 组件”：UI SDK 没有这些视觉组件，硬换只会多一层包装。
- 不把 `DataGrid` 换成 UI SDK 的列表：虚拟化、列管理、筛选是 TanStack/Dice 的职责。
- 不把 `CodeMirror`、`Konva`、图表 SVG 纳入行为层。

## 6. API 与 CSS 断点

| 断点 | 影响面 | 处理 |
| --- | --- | --- |
| `asChild` | 48 处、29 个文件 | 适配层把 child 转成 `render`；先保兼容，P4 再收敛 |
| `data-[state=open]` / `data-[state=checked]` | 适配层与部分页面 | 改成 `data-open` / `data-checked` 等；逐组件对照官方 Styling 表 |
| `data-[side=...]` / `data-[orientation=...]` | 浮层、Tabs、Slider | 改成 `data-side` / `data-orientation`；值来自 SDK 状态 |
| 关闭动画 | Dialog/Menu/Popover/Tooltip/Drawer | 用 `data-starting-style` / `data-ending-style`，不再等 `data-state=closed` |
| `DialogOverlay` | 26 个 Dialog 使用点 | 换 `DialogBackdrop`，或让 `DialogContent` 用 `::backdrop` |
| `TabsTrigger` / `TabsContent` | 27 个文件 | 换 `TabsTab` / `TabsPanel`；适配层可保留旧名 |
| `Select` 组合 | 18 个文件 | 与 SDK 组合接近；适配层吸收 `SelectValue`/`SelectItemText` 差异 |
| `Menu` 组合 | 2 个直接导入 + `ObjectMenu` | 换 `MenuContent`/`MenuItem`/`MenuSub`；右键用 `MenuContextTrigger` |
| Toast 命令式 | `toast.ts` + 调用方 | 换 `toast()` / `createToaster()` + `OverlayHost`；页面调用不变 |
| Confirm/Modal | `ConfirmProvider` / `useModals` | 评估 `confirm()` / `createConfirm()`；先保留项目 API |
| jsdom top layer | 40 个测试文件 | P0 先解决 `showPopover`/`<dialog>`/`matchMedia` 等 polyfill 或改用浏览器测试 |

## 7. 分阶段路径

### P0 试点（3–5 人日，硬门禁）

范围：

- 安装 `@ui-sdk/react@0.1.0-beta.24` 与 `@ui-sdk/core@0.1.0-beta.24`（精确版本）。
- `src/index.css` 加 `layer.css`；主窗口挂 `OverlayHost`。
- 只改 `Button`、`Input`、`Field`、`Dialog`、`Menu`、`Select`、`Tooltip` 七个适配文件。
- DEV-only UI Lab：浅/深/高对比度、Mica 开/关、500×480 与 1280×720、键盘、焦点恢复、top layer、动画。

退出条件（任一不满足就停下来，不进入页面）：

- 现有 Fluent 外观没有可见变化；`.windows-flyout`、Mica、`forced-colors`、焦点环仍正确。
- WebView2 里 top layer 正常；Dialog 的 modal/focus/Escape/关闭动画可接受。
- 不引 `web.css` 时，浮层关闭/遮罩/隐藏仍正确（靠 `layer.css`）。
- `npm run typecheck`、`npm run lint:ci`、试点测试、`npm run build` 通过；记录 bundle 基线。
- jsdom 的 top layer 方案确定；React 19.3 + React Compiler 无阻断。

产出：`docs/audits/ui-sdk-spike-2026-12-xx.md`（截图、bundle、失败点、go/no-go）。

### P1 原子控件（8–12 人日）

范围：Button、Input、Textarea、Label、Field、Checkbox、Switch、RadioGroup、Slider、Progress、Toggle、Separator、Tooltip。

产出：公共 API 不破；`asChild` 兼容；`data-*` 状态映射；组件契约测试（焦点、禁用、键盘、错误态、高对比度）。

退出条件：`src/components/ui` 之外没有新增直接 Radix 导入；20 个代表页面浅/深/高对比度走查通过。

### P2 浮层、集合与表单（12–18 人日）

范围：Dialog、AlertDialog、Menu、Popover、Tabs、Select、Combobox、Command、Drawer、Toast、Accordion、ScrollArea、Resizable/WorkbenchSplit、FileInput/FileDropzone、ObjectMenu。

产出：top layer、焦点陷阱、Escape、焦点恢复、`data-starting/ending-style` 动画、Toast/Confirm、`ObjectMenu` 右键。

退出条件：40 个代表页面与全部浮层交互走查；`DataGrid` 的 61 个消费页无列宽/选择/虚拟化回归；bundle 在预算内。

### P3 页面清扫（12–20 人日）

按领域分批：设置、工作台/首页、资产/模型、工具链/系统、NLP、视觉、Agent/Skills、其余。

每批：清掉页面直接 Radix、裸 `windows-*` 控件类、旧 `data-[state]` 选择器；检查 `space-y-*`/`> *` 是否命中 top layer；检查浮层内点击是否冒泡到卡片/链接。

退出条件：`src/` 无直接 Radix 导入；`MaterialColorPicker`、`LabModeTabs` 两处页面级组件一并去处；全部页面 smoke；500×480 与 2560×1600 无横向溢出；键盘走查通过。

### P4 清退与文档（3–5 人日）

范围：删除 19 个 `@radix-ui/*` 直接依赖、`vaul`、`sonner`、`cmdk`、`components.json`；评估 `@shadcn/react` 的 message-scroller、CVA、`@base-ui/react`；删除死 CSS；更新全部现行文档。

退出条件：`npm test`、`typecheck`、`lint:ci`、`lint:compiler`、`format:check`、`build` 通过；原生 Tauri 安装版验收；文档无现行 shadcn/Radix 表述。

## 8. 两份 MD 的改法与切换时机

你说的「俩 MD」，我按 **`AGENTS.md` + `docs/engineering-standards.md`** 理解；`docs/design-spec.md` 是 UI 派生规范，必须同步。

### 8.1 迁移期（P0 开始即可提交）

`AGENTS.md` 的技术选型条目后新增：

> 通用 UI 的行为层统一使用 `@ui-sdk/react` + `@ui-sdk/core`（vercel-labs/ui，固定版本）；业务页面只从 `src/components/ui/` 导入，不直接引用 SDK parts。使用前先读 `node_modules/@ui-sdk/react/docs/llms.txt`；自建 primitive 再读同目录 `core.md` 与 `rendering.md`。视觉仍由 `windows-theme.css` 与 Tailwind 负责，不引入 `@ui-sdk/core/web.css`。迁移期 Radix/shadcn 仅作待清退存量，禁止新增。

`AGENTS.md` 的文件导入条目把「项目 shadcn `Button` + `Input` 组合」改为「项目 UI SDK 适配层 `Button` + `Input` 组合」。

`docs/engineering-standards.md` 的默认技术表：

- 「通用 UI」行改为：**UI SDK 行为层 + 项目 Fluent 适配层**；入口 `@ui-sdk/react/<component>` + `src/components/ui/`；业务页面只导入项目控件。
- 「样式与主题」行**保持不变**：Tailwind + Fluent 语义 token；这正是「保持 Fluent Design」的证据。
- 「控件」段新增：行为、ARIA、焦点、键盘由 UI SDK 提供；颜色、尺寸、材质、动效由 Tailwind/Windows token 提供；不引入 `web.css`。
- `NativeSelect` 说明里的「单选可见部分已使用 Radix」改为「单选保留原生 select；复杂列表使用 UI SDK Select」。

### 8.2 完成态（P4 合并后）

- 技术表不再出现「shadcn / Radix」；写成「UI SDK 行为层 + 项目 Fluent 适配层」。
- 维护流程从「更新 Radix 源码」改成「升级 `@ui-sdk/react` 固定版本、读包内 docs、跑组件契约测试、对比 ARIA/焦点/top layer 行为」。
- `components.json` 删除；历史 shadcn 审计保留日期语境，不再作为现行规范。

### 8.3 派生文档同步

| 文档 | 改动 | 时机 |
| --- | --- | --- |
| `docs/design-spec.md` | §8 `UI 组件` 改 UI SDK 行为适配层；§6.6 的 Select/NativeSelect 说明改 UI SDK；FileDropzone 改 UI SDK Button/FileInput；滚动条去 Radix；§9.1 CSP 增加 UI SDK 注入样式说明；补 top layer 的父级选择器约束 | P0/P1 |
| `docs/ui-component-maintenance.md` | 首段与「上游更新步骤」改成 UI SDK 行为适配层；ObjectMenu 的 Radix 说明改 Menu；补 beta 锁版本 | P0 |
| `docs/framework-maintenance.md` | 「shadcn 与上游组件更新」改为「UI SDK 与行为层更新」；写 beta 升级门槛 | P4 |
| `docs/desktop-development.md` | 技术栈与目录说明去 shadcn/ui，补 UI SDK | P1 |
| `README.md` | 如出现技术栈描述则同步；当前主要是设计规范链接 | P4 |
| `docs/audits/**`、`docs/plans/2026-06-*` | 历史记录不改，保留日期语境 | 不适用 |

## 9. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| beta API/缺陷 | 升级即破坏，或组件行为不完整 | 精确锁 `0.1.0-beta.24`；适配层隔离；不自动升级；P0 先跑核心组件；必要时按 Apache-2.0 打补丁或回退单个适配器 |
| top layer / WebView2 | 浮层不显示、层级错、无法关闭 | P0 在真实 `npm run tauri:dev` 验证；保留 `container` 逃生口；记录 WebView2 版本 |
| jsdom 不支持 top layer | 大量测试失败 | P0 用 `@ui-sdk/core/testing` + 必要 polyfill；浮层关键路径改浏览器测试；不逐个 mock |
| 父级选择器命中 top layer | `space-y-*`、`> *` 给浮层加样式 | P1/P2 审计含浮层的容器；用 `> :not([popover])` 或 `container` |
| 浮层事件冒泡 | 点浮层触发外层卡片/链接 | 审计 `ObjectMenu`、表格行、卡片入口；必要时 `stopPropagation` 或调整 DOM |
| `data-*` 状态属性变化 | 现有样式/动画失效 | 逐组件按 Styling 表映射；P0 建映射表；动画改 `data-starting/ending-style` |
| 不引 `web.css` 后的可见性 | 关闭内容不隐藏、backdrop 缺失 | 必须引 `layer.css`；P0 逐组件验证关闭/遮罩/隐藏；只补必要 CSS，不引整套视觉 |
| `asChild`/`render` | 48 处组合行为变化 | 适配层兼容；P1 先保 API；P4 再收敛 |
| 106 页视觉/行为回归 | 长尾页面漏改 | 适配层减少页面改动；按领域清扫；截图与键盘走查 |
| 包体/启动 | Tauri 冷启动变慢 | 按组件子路径导入；记录基线；设 vendor 净增预算 |
| 可访问性回归 | 键盘/读屏行为变化 | 组件契约测试 + Narrator/强制色/200% 缩放验收 |
| 文档与包版本漂移 | agent 读到旧 API | AGENTS.md 指向包内 docs；锁版本；升级时同步文档 |

## 10. 验收

### 10.1 每阶段命令

```powershell
npm run typecheck
npm run lint:ci
npm run lint:compiler
npm run format:check
npm test
npm run build
```

UI/状态/数据层改动按影响补跑定向测试；文档改动只检查链接、格式和源码描述。

### 10.2 视觉与交互矩阵

| 维度 | 必测 |
| --- | --- |
| 主题 | 浅色、深色、高对比度 |
| 材质 | Mica 开、Mica 关、减少透明、节电模式 |
| 尺寸 | 500×480、1280×720、2560×1600；125%/150%/200% 缩放 |
| 输入 | 纯键盘、Tab 顺序、Escape、焦点恢复、方向键、空格/Enter |
| 浮层 | top layer、遮罩、关闭动画、焦点陷阱、滚动锁定 |
| 状态 | 默认、悬停、按下、聚焦、禁用、加载、错误、只读 |
| 读屏 | Dialog 标题/描述、菜单项名称、表格行列、Toast 播报 |

### 10.3 原生验收

浏览器预览不能证明 Mica、DPI、高对比度、Narrator、Tauri 文件拖拽和原生窗口按钮。P4 必须用安装版或 `npm run tauri:dev` 在 Windows 上验收，并记录未覆盖项。

### 10.4 依赖与全局样式

- 精确版本：`@ui-sdk/react`、`@ui-sdk/core` 均为 `0.1.0-beta.24`，锁文件一致。
- `src/index.css` 含 `@ui-sdk/core/layer.css`，且不再含 `@ui-sdk/core/web.css`。
- 直接 `@radix-ui/*` 为 0；`components.json` 删除；`cmdk`、`vaul`、`sonner` 是否清退按实际替换结果。

## 11. 工作量与并行

| 阶段 | 人日 | 可并行 |
| --- | --- | --- |
| P0 试点 | 3–5 | 否，阻塞后续 |
| P1 原子控件 | 8–12 | W2 内部可按组件拆 |
| P2 浮层/集合/表单 | 12–18 | W3、W4 可并行 |
| P3 页面清扫 | 12–20 | 按领域并行 |
| P4 清退与文档 | 3–5 | 部分并行 |
| 合计 | 约 38–60 人日 | 单人 8–12 周；2–3 条工作流 5–7 周 |

工作流：

- W1 基础设施（`layer.css`、`OverlayHost`、测试 polyfill）→ W2 原子 → W3 浮层 + W4 集合/表单（并行）→ W5 页面清扫（并行）→ W6 清退/文档。
- 写作用域按 `src/components/ui/<组件>.tsx`、`src/index.css`、`src/styles/*`、`docs/*` 拆分；同一文件不要两个代理同时改。

## 12. 下一步

1. 确认「俩 MD」的指代；如果还包括 `docs/design-spec.md`，我会把它列为第三份同步文档。
2. 读 `https://ui-sdk.dev/docs/react/llms.txt` 与包内 docs；确认 beta 锁版本策略。
3. 建 P0 分支；记录当前 `npm run build` 的 bundle 基线；按 §7 的 P0 范围做 spike。
4. Go 之后先提交迁移期文档规则，再进入 P1；No-go 则回到本文改架构或暂缓 beta 采用。

## 13. 实施结果（2026-12-05）

- **P0–P4 已落地**：`src/components/ui` 的 Radix/vaul/cmdk/sonner 行为层已全部替换为 `@ui-sdk/react` parts；视觉仍由 `windows-theme.css` 与 Tailwind 提供。
- **锁版本**：`@ui-sdk/react` 与 `@ui-sdk/core` 均为 `0.1.0-beta.24`，精确版本，不使用 `^`。
- **依赖清退**：删除 19 个 `@radix-ui/*`、`vaul`、`sonner`、`cmdk`、未使用的 `@shadcn/react` 与 `components.json`；未使用的 `message-scroller` 适配器已删除。`npm ls` 无缺失依赖，`src/`、`tests/` 无上述库的直接 import。
- **静态检查**：`npm run typecheck`、`npm run lint:ci`、`npm run lint:compiler`、`npm run format:check` 全部通过；生产构建 `npm run build` 通过，`@ui-sdk` vendor chunk 约 409 KB（未压缩）。
- **残余适配修复**：把仍按 Radix 状态命名的 CSS 改为 UI SDK 的 `data-selected` / `data-checked` / `data-indeterminate` / `data-open`；Select 选中项、Checkbox/Switch 高对比度状态恢复；HelpTooltip 改为可聚焦 `span`，避免 disabled fieldset 内不可达；Dialog/Popover/Menu/Sheet/Drawer 内容阻止点击冒泡到可点击卡片；快捷键排除 `data-closed`。
- **UI 回归**：新增 Popover 点击隔离测试；定向工具提示、代理、NLP、图像工作台测试全部通过。
- **全量测试**：`npm test` 的 Vitest 305 个测试文件全部通过；1766 项测试中 1763 通过、3 跳过；包含 `nlp-corpus-parquet` 的 hyparquet 适配修复、Agent bridge 与复合控件迁移测试。DSH 中 `test:hooks` 因需要实际调用 git/eslint/cargo 会明确跳过；普通终端仍执行完整集成测试。
- **测试环境适配**：`tests/setup.ts` 增加 jsdom 的 popover/top layer、`inert`、`performance`、`getAnimations`、`CSS.supports`、WebCrypto、Streams polyfill；`vite.config.js` 的 fakeTimers 排除 `performance`，避免 UI SDK 运行时被测试时钟截断。这些只影响测试，不进入产品运行时。
- **纯前端验收（2026-12-05）**：在真实 Chromium + Vite 中运行真实设置页/`Ctrl+K` 命令面板，不启动 Tauri 后端、不读写真实配置；浅色、深色、约 969px 窄视口、Select 选中与键盘、Dialog/Escape/焦点返回、Toast、Tooltip、Tabs 方向键均通过。临时组件画廊入口已归档删除，记录与截图见 [纯前端验收记录](../acceptance/2026-12-05-ui-sdk-pure-frontend.md)。
- **DSH 沙箱兼容**：`npm run build` / `dev` / `test` 通过 `scripts/vite-sandbox-shim.cjs` 预加载，并使用 `--configLoader native`；shim 只在 `DSH_SESSION_ID` / `DSH_SHELL` 存在时替换 Vite 的 `net use` 网络盘探测。Vitest 在 `vite.config.js` 固定 `pool: "vmThreads"`。因此不再需要修改 `node_modules/vite`，普通终端行为不变。
- **DataGrid Agent 边界**：表格模型不进入 UI SDK 快照；行内 UI SDK 按钮仍是 Agent 可操作面，PortsPage 的“结束进程”已加 `data-agent-confirm`，确认文案包含 PID 与进程名。需要行选择/打开整行的表，应另建稳定行 ID 的领域 primitive，而不是暴露整表 DOM。

- **Agent 语义桥**：`src/agent.ts` 在 React 渲染前创建 `createAgent`，并通过 `registerTools` 在支持 WebMCP 的浏览器注册 `snapshot` / `query` / `act`。读操作开放；写入先 `window.confirm`；Tabs/Accordion 导航与 `setOpen` / `setQuery` 直接允许；`press` 仅在 `data-agent-confirm` 标记时确认放行。`SecretInput` 已标 `data-agent-secret`。桥只覆盖 UI SDK 组件，Dice/CodeMirror/Konva 等非 SDK 控件不在快照中。
- **第二轮复合适配**：`TokenizerPicker` 的 Combobox 改用 UI SDK parts；仓库文件批量操作改用 UI SDK Toolbar（并标 `data-agent-confirm`）；`WorkbenchSplit` 内部改用 UI SDK Resizable，保留像素下限、窄窗上下回退、旧 storage key 和本地比例。Stepper/Sortable 仍保留 Dice 源码实现，DataGrid 继续 Dice 布局 + TanStack Table（UI SDK 没有对应模型层）。

- **原生边界**：纯前端验收已覆盖组件视觉与交互；真实 Tauri 窗口的 Mica/DPI/Narrator 实机验收仍需用户复核。DSH 沙箱 token 对 `%LOCALAPPDATA%\lml-tool-storage\session.lock` 只有读权限，应用启动时报“存储暂不可用”；且用户要求 Computer Use 不触碰真实配置，因此没有改用真实用户会话启动。请在普通用户会话运行 `npm run tauri:dev` 或安装版，按 §验收清单复核。

### 原生验收清单

1. 启动后确认标题栏、Mica/半透明背景、深浅主题与系统强调色一致。
2. 打开 Dialog、Sheet/Drawer、Menu、Select、Popover、Toast/Confirm，确认 top layer 顺序、遮罩、Escape/外部点击和焦点返回。
3. 键盘走查：Tab 顺序、Select 搜索/方向键、Menu 子菜单、Tabs 方向键、Tooltip 聚焦、禁用控件不可达。
4. 高对比度模式检查 Checkbox/Switch 选中态、Select 选中项、Tab 下划线、菜单高亮与焦点环。
5. 窄窗与 125%/150% DPI 下检查弹层裁切、滚动区域、32/36px 目标尺寸与 Toast 位置。

## 附录：选型事实与参考

- 仓库：https://github.com/vercel-labs/ui
- 文档：https://ui-sdk.dev/docs
- React 文档单文件：https://ui-sdk.dev/docs/react/llms.txt
- 安装：`npm install @ui-sdk/react@0.1.0-beta.24 @ui-sdk/core@0.1.0-beta.24`
- 许可：Apache-2.0
- 关键约束：无样式、无 Provider、无 Portal、React 19+、按组件子路径导入。

数据来自 2026-12-04 的仓库检索与 npm registry；UI SDK 仍处 beta，实施前以锁定的 `0.1.0-beta.24` 类型定义与包内 docs 为准。
