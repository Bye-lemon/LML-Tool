# TODO4Human — 后续考虑

以下为个人工具箱 roadmap 中**暂缓**的项（用户确认后续再考虑）。

## 桌面集成

- [ ] **全局快捷键**（窗口隐藏时也可用）：如 `Win+Shift+K` 打开命令面板，需 `tauri-plugin-global-shortcut` 与快捷键冲突策略
- [ ] **应用内自动更新**：in-app 检查更新 + 下载 NSIS 安装包（或 Tauri updater 通道）

## 产品体验

- [ ] **首次运行向导**：检测 `~/.lml-tool/`、引导启用工具、配置 AWS/网络、自启与托盘说明
- [ ] **Pinned 同步到 Jump List / 托盘**（当前 Jump List 为固定项 + 导航链接）

## 新工具模块（第三节建议）

- [ ] 网络诊断（ping、DNS 刷新、路由表、当前代理状态面板）
- [ ] Hosts / DNS profile 切换
- [ ] 端口占用 / 进程管理
- [ ] 剪贴板 / 文本小工具
- [ ] SSH / RDP 快捷入口
- [ ] 配置目录跨机器同步（U 盘导出已有，可扩展为双向）

---

## 已完成（本轮）

- [x] 单实例 + 二次启动聚焦窗口 / 深链参数
- [x] Windows 任务栏 Jump List（固定任务 + 导航链接）
- [x] Windows 凭据管理器（已有 backend；补充设置说明与健康检查展示）
- [x] 命令面板：固定 / 最近 / 快捷操作（网络 profile）
- [x] 首页：固定工具、最近使用、卡片 Pin
- [x] 操作日志页（读取 operations.log）
- [x] 健康检查 + 诊断包 ZIP 导出
- [x] EC2 离线/凭证类错误文案
- [x] CLI/GUI 对照表（设置 · 系统）
- [x] 托盘菜单增强、NavigationMenu 侧栏样式、Progress 导出、表格操作常显开关
