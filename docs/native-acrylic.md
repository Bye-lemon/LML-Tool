# 原生 Acrylic 可行性

日期：2026-12-05。结论：**当前保留窗口级原生 Mica + WebView 内 CSS 模糊的浮层**；不把每个 DOM 浮层改成原生 Acrylic 窗口。

## 当前实现

- 主窗口使用 DWM `DWMWA_SYSTEMBACKDROP_TYPE = DWMSBT_MAINWINDOW`（Mica）。
- 菜单、Popover、Tooltip 使用 `.windows-flyout` 的 24px `backdrop-filter` 模糊，模糊的是 WebView 内部内容，不是桌面合成器的 Acrylic。
- 高对比度、关闭透明度、节电、Mica 不可用时全部退回实色。

## 可选的原生方案

### 1. DWM Acrylic（窗口级）

`DWMSBT_TRANSIENTWINDOW` 是 DWM 提供的 Acrylic 材质，但作用对象是**顶层窗口**，不是某个 DOM 元素。

- 若只想给“命令面板/单个浮层”用，需要为它创建独立的透明 Tauri 窗口，并自行处理定位、焦点、 Escape、外部点击、屏幕边界和多显示器。
- 现有菜单/Popover 由 UI SDK top layer 管理，数百个入口共享同一套定位与焦点逻辑；逐浮层改原生窗口会破坏这套行为。
- 结论：技术上可行，但不适合作为全站默认实现。

### 2. `SetWindowCompositionAttribute` + AccentPolicy

这是未公开的 Win32 路径，常见于旧版 Electron/Tauri 的“Acrylic 窗口”。

- 作用于整个主窗口，不能只作用于浮层；与 Mica 互斥。
- API 未文档化，Windows 更新可能改变行为；不适合作为长期稳定方案。

### 3. WinUI 3 `AcrylicBrush` / XAML Island

- 这是真正的 WinUI 材质，但需要 Windows App SDK 宿主或 XAML Island。
- 会引入第二套 UI 运行时和焦点/可访问性边界，超出当前 WebView + Fluent token 架构。

### 4. 保留 CSS 模糊（当前）

- 视觉上接近临时浮层的 Acrylic，且能跟随主题、强调色、高对比度和减少透明度。
- 局限是模糊不到桌面或其他窗口；对应用内浮层通常足够。

## 建议

1. 默认继续使用当前方案。
2. 如果产品明确要求“原生 Acrylic 命令面板”，先做一个独立原生窗口原型，只覆盖命令面板一个入口，验收定位、焦点、多屏、高对比度和性能后再决定是否推广。
3. 不把 `SetWindowCompositionAttribute` 作为主路径。