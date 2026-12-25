# TODO4Human — 后续考虑

以下为个人工具箱 roadmap 中**暂缓**的项（用户确认后续再考虑）。

## 迁移待办（2026-12-12 从已删除的计划/审计文档迁入）

原 plan、audit 与验收文档按「git 历史即档案」删除；以下未完成项保留在这里，逐项完成后再删。

- [x] **Office Lint 扩展**：PDF 文本层 / 假脱敏 / 敏感信息与机密标识 / XMP / 批注展平，Word 分页与页码修复，Excel 列宽 / 行高 / 打印分页 / 图表可读性，PPT 对比度 / 页码 / 批注，统一字体设置（西文 + CJK，Excel 单字体，PDF 不纳入），颜色预览、按页 / 工作表筛选、预设导入导出、问题搜索、快捷键、Web Worker 与可视化摘要；批量队列与报告导出按要求未做，字体嵌入 / 子集化未做；细项见 git 历史 `docs/office-lint-todo.md` 与提交历史。
- [x] **视觉工具箱计划剩余验收**：R1–R13 入口、共享导出信封 ≥5 页、VisualComparePreview ≥4 页、cv-bench 多图、EXIF 直方图（2026-12-23 复验通过：补齐 `cv-bench-page.test.tsx` AC-05 三图导出全部、`visual-toolbox-toggle.test.ts`、`analytics-exif-meta.interaction.test.tsx`；门禁全绿，`typecheck`/`lint:ci`/`format:check`/`npm test` 367 files 2447 passed；用户明确豁免 AC-01/03/04/07 的 `no-test` 追溯缺口与桌面硬件/原生弹窗可选抽查）。

## 桌面集成

- [ ] **全局快捷键**（窗口隐藏时也可用）：如 `Win+Shift+K` 打开命令面板，需 `tauri-plugin-global-shortcut` 与快捷键冲突策略

## 产品体验

- [ ] **首次运行向导**：检测 `~/.lml-tool/`、引导启用工具、配置 AWS/网络、自启与托盘说明

## 素材搜索

- [ ] **中文别名**（2026-12-12 记）：关键词检索只有 `materials.rs` 里 40 条中英对照表，中文概念大多查不到。计划给 12,228 个字形离线预生成 3–6 个中文别名（camera → 相机 / 拍照 / 摄影 / 照片），随 catalog 版本缓存、离线可用。Iconify 的 `aliases` 已接入（旧名与同义名走同一条检索），手绘检索也已接入，三条路互补。

## 新工具模块（第三节建议）

- [ ] 网络诊断补齐：ICMP ping、DNS 刷新（FlushDns）、完整路由表（当前 `/net/interface`「网络诊断」已含默认路由、DNS 服务器、当前代理状态面板与 DNS/TCP 探测）。
- [ ] RDP 快捷入口（`mstsc` / `.rdp`；SSH 配置管理、一键终端与端口转发均已实现）。
- [x] 配置目录跨机器同步（2026-12-25 已补齐 `.lml-backup` v2 覆盖面：显式 `voice_input` 段、5 个独立配置文件、12 项 `ui_preferences` 白名单与主题实时同步、`Merge` 递归深合并、`Replace` 方案 B 不删本地文件、4 MiB 明文 / 6 MiB 文件上限校验、兼容 v1；双向同步经用户确认不做。用户明确豁免 AC-08/AC-09 的 `no-test` 追溯缺口）。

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

2026-12-06 复查结论；2026-12-13 批量升级后，只剩下面标 `[ ]` 的项仍冻结。

- [x] chrono：0.4.46 有 RUSTSEC-2026-0543（unmaintained）。xet 1.8.2 起已不再拉 chrono，残留来自本项目直用 + `tera`（tokei 构建依赖，经 chrono-tz）；触发条件：tokei 的构建依赖不再用 chrono-tz，或本项目改用 time/jiff 且不牵动该链路。
- [x] hf-xet 已升级到 1.8.2（2026-12-13）：当前 `native-tls` + `no-default-cache` 组合下不再引入 chrono/humantime（`cargo tree -i humantime` 无此包），`XetSessionBuilder` 等公开 API 未变，`--ignored` 的真实网络冒烟用例通过。
- [x] tokei 已升级到 15.0.0（2026-12-13）：项目用 `default-features = false`，`serde_yaml` 是可选 `yaml` 特性、不参与编译；锁文件只动 tokei / toml / toml_datetime，`code_stats` 单测全过。
- [ ] tokenizers：卡点是 1.0.0-rc.6 的 `Encoding` 去掉了 token 文本与 offsets（`tk-encode` 只剩 ids/type_ids/attention_mask），分词高亮无法实现；0.23.2 仅多一个 `paste` 的 unmaintained 提示。触发条件：1.0 恢复 offsets/token 文本并发布正式版。
- [x] @tanstack/react-virtual 已升级到 3.15.3（2026-12-18，virtual-core 3.22.1）：`getRect` 改读 `clientWidth`/`clientHeight`，`tests/nav-page.test.tsx` 补齐几何 mock 后原用例通过。
- [x] eslint 已升级到 10.17.0（2026-12-13）：`eslint-plugin-jsx-a11y@6.10.2` 的 peer 仍停在 ^9，但规则在 ESLint 10 下实测正常，用 `package.json` 的 `overrides` 指向根 eslint 版本越过；`@eslint/js` 在 ESLint 10 不再是传递依赖，已显式声明。
