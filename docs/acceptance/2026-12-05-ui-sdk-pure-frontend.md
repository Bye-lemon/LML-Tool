# UI SDK 纯前端验收（2026-12-05）

## 范围

- 在 Vite 开发服务器 + 真实 Chromium 中运行 UI，不启动 Tauri 后端，不读写 `%USERPROFILE%\.lml-tool`；浏览器 web fallback 相当于空 mock，Tauri `invoke` 不执行。
- 覆盖真实设置页与 `Ctrl+K` 命令面板；临时组件画廊入口已归档删除，截图保留在本目录。
- 浏览器只写入临时页面状态；本验收没有触发任何真实应用配置写入。

## 结果

| 检查项 | 结果 |
| --- | --- |
| 浅色主题组件画廊 | 通过 |
| 深色主题组件画廊 | 通过 |
| 窄视口（约 969px）组件画廊 | 通过，弹层/表单未横向溢出 |
| Select 打开、选中、键盘方向键 + Enter | 通过；选中项有左侧强调条和勾选 |
| Dialog 打开、遮罩、Escape 关闭、焦点返回触发按钮 | 通过 |
| Toast 顶部居中、状态图标、关闭按钮、`role=status` 区域 | 通过 |
| Tooltip 悬停显示在 top layer | 通过 |
| Tabs 方向键切换、`aria-selected`/`data-state` 同步 | 通过 |
| 真实设置页在 web fallback 下渲染 | 通过 |
| `Ctrl+K` 命令面板（UI SDK Command + Dialog） | 通过 |

## 截图

![浅色组件画廊](./gallery-light.png)

![深色组件画廊](./gallery-dark.png)

![窄视口组件画廊](./gallery-narrow.png)

![Dialog 与遮罩](./dialog.png)

![Toast](./toast.png)

![Tooltip](./tooltip.png)

![真实设置页（web fallback）](./settings-real.png)

![命令面板](./command-palette.png)

## Agent bridge

- `src/agent.ts` 在 React 渲染前创建 `createAgent`，Web 端可通过 `window.uiAgent` 读取 `snapshot`、`query`，并调用 `act`。
- 实测 `snapshot()` 能列出侧栏 Menu/Popover、设置页 Button/Radio/Switch 等 UI SDK 组件；用 `act` 对 Popover 执行 `setOpen(true)` 成功，未触发配置写入。
- 写入策略：`setValue` / `setChecked` 等先 `window.confirm`；Tabs/Accordion 导航和 `setOpen` / `setQuery` 直接允许；`press` 需要 `data-agent-confirm`。`SecretInput` 使用 `data-agent-secret`，快照值为 `[redacted]`。
- 当前 Chromium 没有 `document.modelContext`，所以 WebMCP 不注册；`tests/ui-sdk-agent-webmcp.test.ts` 用 mock 验证三个工具会注册。Tauri WebView2 是否支持 WebMCP 需实机确认。

## 未覆盖

- 原生 Tauri/WebView2 的 Mica、真实标题栏、系统强调色、Narrator 与真实 DPI 缩放。这些需要普通用户会话运行 `npm run tauri:dev`，不能在当前 DSH 沙箱内安全完成。
- 高对比度系统模式未在浏览器中强制模拟；对应的 CSS 选择器已由静态审计和单元测试覆盖，仍需 Windows 高对比度实机复核。

## 复现

```powershell
npm run dev
# 真实设置页：http://localhost:5173/#/settings/general
# 命令面板：Ctrl+K
```

不启动 Tauri，不读写真实配置。
