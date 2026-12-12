# TODO4Human — 后续考虑

以下为个人工具箱 roadmap 中**暂缓**的项（用户确认后续再考虑）。

## 迁移待办（2026-12-12 从已删除的计划/审计文档迁入）

原 plan、audit 与验收文档按「git 历史即档案」删除；以下未完成项保留在这里，逐项完成后再删。

- [ ] **Office Lint 扩展**：PDF 文本层 / 假脱敏 / 敏感信息与机密标识，Word 分页与页码，Excel 列宽 / 行高 / 打印分页，PPT 对比度 / 页码 / 批注，批量队列与报告导出；细项见 git 历史 `docs/office-lint-todo.md`。
- [ ] **DSH 插件更新 TUI v2 的 6 项验收**：dry-run JSON、停机升级、私服缺版本回退、daemon 起不来回滚、无 TTY、主题与全最新；设计见 git 历史 `docs/dsh-plugin-update-tui-v2.md`。
- [ ] **视觉工具箱计划剩余验收**：R1–R13 入口、共享导出信封 ≥5 页、VisualComparePreview ≥4 页、cv-bench 多图、EXIF 直方图。
- [ ] **智能输入维护矩阵**：记事本 / VS Code / 浏览器文本框 / 聊天应用 / Windows Terminal × 中英数字、取消、焦点切换、Alt 组合、设备断开。
- [ ] **herdr 集成 P0 待验清单**（见 git 历史 `docs/herdr-integration.md`）。
- [ ] **CLI Skill 漂移**：`src-tauri/src/samples/lml_cli_skill.md` 的命令清单手工维护；用 CLI 的 clap help 生成或加一致性测试。

## 桌面集成

- [ ] **全局快捷键**（窗口隐藏时也可用）：如 `Win+Shift+K` 打开命令面板，需 `tauri-plugin-global-shortcut` 与快捷键冲突策略
- [ ] **应用内自动更新**：in-app 检查更新 + 下载 NSIS 安装包（或 Tauri updater 通道）

## 产品体验

- [ ] **首次运行向导**：检测 `~/.lml-tool/`、引导启用工具、配置 AWS/网络、自启与托盘说明
- [ ] **Pinned 同步到 Jump List / 托盘**（当前 Jump List 为固定项 + 导航链接）

## 素材搜索

- [ ] **中文别名**（2026-12-12 记）：关键词检索只有 `materials.rs` 里 40 条中英对照表，中文概念大多查不到。计划给 12,228 个字形离线预生成 3–6 个中文别名（camera → 相机 / 拍照 / 摄影 / 照片），随 catalog 版本缓存、离线可用。Iconify 的 `aliases` 已接入（旧名与同义名走同一条检索），手绘检索也已接入，三条路互补。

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

## 依赖维护（安全审计后续）

2026-12-06 复查结论：以下四项在当前上游状态下都不宜继续升级，已记录触发条件，等上游变化后再动。

- [x] chrono → time：xet-\* 1.8.1 仍依赖 chrono ^0.4，迁移本项目 36 处调用无法移除该 crate，advisory 不会消失；触发条件：xet 上游改用 time 或其他时间库。
- [x] hf-xet 1.8.x：xet-runtime 1.8.1 仍依赖 chrono/humantime，升级没有安全收益且会冒险改动固定传输链（现固定 1.6.0）；触发条件：上游移除这两个依赖或 hf-xet 出现安全公告。
- [x] nalgebra / tokenizers / tokei：nalgebra 0.35 已改用 simba 0.10（不再用 paste），但 tokenizers 0.22.2 稳定版仍依赖 paste；tokei 15.0.0 仍用 term_size/chrono-tz，且新增 serde_yaml 0.9 会重新引入 unsafe-libyaml，明确不升级 tokei；触发条件：tokenizers 1.0 稳定版发布。
- [ ] 2027-06-30 复核 lru 的 vendor 补丁（glib 已随 Tauri 2.13 升级移除，见 [docs/decisions.md](docs/decisions.md)）。
- [ ] @tanstack/react-virtual 固定在 3.14.3：3.14.31 在 jsdom 下让虚拟化导航列表清空可见区间；3.15 发布后验证并在测试里重新覆盖该行为。
- [ ] eslint 10：Dependabot PR #27 因 eslint-plugin-jsx-a11y 等仍声明 eslint ^9 peer 而无法安装（ERESOLVE），等插件发布支持 eslint 10 的版本后再升级。
