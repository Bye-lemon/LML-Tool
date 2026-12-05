# DSH 插件更新 TUI · v2 设计说明（Fluent）

> 面向 `C:\Users\Administrator\Desktop\update-dsh-plugins.py`（v1，Textual + 纯文本回退）。
> 视觉与文案约定沿用 [docs/design-spec.md](docs/design-spec.md)：Windows 11 Fluent、语义 token、状态"图标 + 文字"、正文只留输入格式/适用条件/操作后果/陌生概念。

设计稿：`artifacts/dsh-插件更新-tui-升级设计稿`（Open Artifact 画布，三块 artboard：桌面版插件更新页、Fluent 语义与组件规则、命令行 TUI 深色映射）。

---

## 1. 为什么要改

v1 已经把"检查 → 更新"跑通，问题集中在**判断与收尾**，而不是界面：

| # | v1 行为 | 风险 |
| --- | --- | --- |
| 1 | 只读 `profiles/<p>/package.json` 的 `dependencies` | 漏掉全局 npm 安装、git 跟踪、`link:` 本地目录；`dsh.profile.bundles` 与 dependencies 不一致时不提示 |
| 2 | `pnpm outdated` 的 `{}` 被当作"全部最新" | 子进程失败或输出被 Progress 行污染时**误判为已是最新**，且退出码被吞掉 |
| 3 | `version_gt()` 自己切分版本号 | `0.20.1` 与 `0.62.1` 这类乱序版本比较不可靠；预发布版本没有独立语义 |
| 4 | 每个插件单独 `pnpm install` | 8 个插件 = 8 次全树重算；中途失败要逐个回退 |
| 5 | daemon 占用只在报错后才处理 | open-artifact 的 daemon 0.19.1 在跑时 `EPERM`，用户不知道怎么停 |
| 6 | 没有"安装后验证" | 装完只看 `node_modules/<pkg>/package.json`，不看 daemon 是否拉起、`/health` 是否 200 |
| 7 | 没有回滚点 | 失败只能手工改回版本号，锁文件可能已漂移 |

v2 的目标不是换皮，而是把上面 7 条变成**可预演、可停机、可回滚、可被智能体读取**的流程。

---

## 2. 信息架构（与桌面端一致）

### 2.1 三个入口，同一份事实

```mermaid
flowchart LR
  A["命令行 TUI<br/>update-dsh-plugins.py"] --> S["state.json<br/>插件事实 + 本次运行"]
  B["智能体<br/>读 state.json / 调 --plan"] --> S
  S --> C["应用内 插件更新页<br/>设置 / 插件更新"]
  S --> D["插件市场 installed 视图"]
```

- **只读契约**：TUI 只写 `~/.dsh/profiles/<p>/`（manifest、锁文件、`.plugin-backup-*`）与自己的 `state.json`；daemon home、artifact 目录一律只读。
- **可审计**：默认不落日志文件，`--json` / `--log <file>` 时才写；每次运行一条记录（时间、前后版本、退出码、是否需要停机）。
- **确定性优先**：智能体只能用 `--plan` 解释、用 `--yes` 执行，所有判断仍由脚本规则给出。

### 2.2 命令行信息层级

| 区域 | 内容 | Fluent 对应 |
| --- | --- | --- |
| 顶栏 | 产品名 / profile 路径 / registry / 隔离期 / 快捷键 | 标题栏 32px，`--shell` 底 |
| 阶段条 | 检查 → 预演 → 安装 → 校验 | Tab（底边 2px `--primary`） |
| 主区左 | 插件表：插件 / 已装 / 最新 / 类型 / 状态 / 备注 | 卡片 `--card` + 细边框 |
| 主区右 | 详情（diff / 变更说明 / 日志） | 内嵌卡片 `--surface-inset` |
| 进度条 | 阶段 · 完成数/总数 · 当前插件 · 预计/已用 | `--primary` 实心进度 |
| 状态栏 | 快捷键、最后检查时间 | `--shell` 底，12px 次文字 |
| 弹层 | 仅停机、回滚、删除这类不可逆后果 | 对话框（8px 圆角、`--shadow-modal` 对应 TUI 反色框） |

---

## 3. 颜色映射（Textual）

终端没有 Mica 和圆角阴影，**层级只能靠灰阶**：

| 语义 | 深色（默认） | 浅色 | 高对比度 | 用途 |
| --- | --- | --- | --- | --- |
| 窗口底 | `#202020` | `#F3F3F3` | Canvas | 顶栏、状态栏 |
| 内容面 | `#272727` | `#F9F9F9` | Canvas | 主区域 |
| 卡片 | `#2D2D2D` | `#FFFFFF` | Canvas | 表格、日志、弹层 |
| 主文字 | `#FFFFFF` | `#1A1A1A` | CanvasText | 正文 |
| 次文字 | `#C5C5C5` | `#606060` | CanvasText | 表头、备注 |
| 强调 | `#60CDFF` | `#005FB8` | Highlight | 选中竖条、主按钮、进度 |
| 成功 / 警告 / 错误 | `#6CCB5F` / `#FCE100` / `#FF99A4` | `#0F7B0F` / `#9D5D00` / `#C42B1C` | CanvasText + 符号 | 状态 |
| 轮廓 / 焦点 | `#414141` / 反色 | `#E5E5E5` / `#1A1A1A` | ButtonText | 分隔线、Tab 焦点 |

规则：

- **强调色只给"下一步该做的事"**：选中竖条、主操作按钮、进度。可更新状态用强调色而不是黄色，因为它就是下一步。
- **选择与焦点分开**：选择 = 行底 `#414141` + 2 格强调竖条；焦点 = 反色外框（对应 `.focus-windows`），只在 Tab 进入时出现。
- **状态永远"符号 + 文字"**：`↑ 可更新`、`⊘ 规则锁定`、`✓ 已是最新`、`✗ 失败`；高对比度 / 256 色下退化为 ANSI 16 色也还能读。
- 主题启动时读注册表 `AppsUseLightTheme`；`--theme dark|light|auto` 可覆盖。

---

## 4. 插件清单（Inventory）

```
profile manifests (profiles/*/package.json: dependencies + dsh.profile.bundles)
        │
        ├─ node_modules/<name>/.git → 类型 = git，最新 = HEAD（git ls-remote）
        ├─ spec 以 link:/file: 开头 → 类型 = local，不更新
        ├─ createRequire 解析到的 package.json version → 已装版本（唯一可信来源）
        └─ engines 字段 → 与当前 node / dsh 版本比对
npm -g root 下的 dsh-* / %APPDATA%/dsh 中的插件 → 类型 = external，只提示不装
plugin-market 的 installed 记录 → 与 profile 对不上时标黄
```

关键修正：

1. **已装版本**永远取 `node_modules/<pkg>/package.json`（或 `require.resolve`），不取 manifest 里的 spec 字符串。
2. **最新版本**用 `pnpm view <pkg> dist-tags --json`，区分 `latest` 与 `beta/next`；只有 `--prerelease` 才把预发布算进候选。
3. **比较**用 semver 规则（不自己切分）：`0.19.1 < 0.19.2`、`0.90.0 < 0.91.0-beta.2`（预发布低于同号正式版）。
4. **registry**：`pnpm config get registry` 为主源；私服缺版本时**只读地**去官方源查一次并在备注标"官方源兜底"，**不换源安装**，避免两份 node_modules 混用。

---

## 5. 预演（Dry-run）

按 `p` 或进入"预演"阶段时，写出并展示**将要发生的全部改动**，不落盘：

| 预演项 | 展示 |
| --- | --- |
| `package.json` | 逐行 +/- （原 spec → 新 spec） |
| `pnpm-lock.yaml` | 需要补 / 改的沙箱条目数，以及 `minimumReleaseAgeExclude` 追加项 |
| engines | 当前 node/dsh 是否满足，不满足则整行标红并默认跳过 |
| 运行时占用 | 是否自带 daemon、端口、pid、需要停机 |
| 发布隔离期 | 发布时间与已满时长；不满 48h 默认不装（`--force-new` 可越过） |
| 依赖闭包 | 会顺带升级的传递依赖（如 `dsh-mnemon-source-memory-spaces`） |

预演结果可以 `--json` 输出，供智能体解释；`--plan` 等价于"预演 + 输出计划 + 退出码"。

---

## 6. 安装（Install）

1. **快照**：`package.json` + `pnpm-lock.yaml` + daemon 状态 → `.plugin-backup-<时间戳>`（沿用 profile 已有目录格式）。
2. **停机**：只停被更新的插件自己的 daemon（open-artifact 用 `daemon stop` 优雅退出；ego-browser / mnemon 同理探测），超时才 terminate，再超时才 kill。
3. **一次批量安装**：预演阶段已把期望锁算好 → `pnpm install --frozen-lockfile` 一次装完全部目标。
4. **失败兜底**：冻结失败 → 只对失败包放开 → 再冻结；两次都不成功 → **只回退该包**的 spec 并重装，其余成功项保留。
5. **逐条校验**：`node_modules` 版本 == 目标版本、锁文件未漂移、`engines` 仍满足。
6. **重启与健康校验**（open-artifact）：`daemon ensure` → 轮询 `/health` 200 → 读 `version` 字段 == 新版本 → 抽查已有 artifact 目录可读。三条都过才算成功。
7. **回滚**：`x` 键回到最近快照（恢复 manifest + lock → 重装 → 拉起旧 daemon）。

退出码：`0` 全部成功 / `1` 有失败 / `3` 需要停机但未允许 / `4` 全部被跳过。

---

## 6.1 Windows 原生通信（不弹控制台）

进入页面时曾弹出一排黑色终端窗口：v1 用 `Command` 直接调 `where`、`netstat`、`powershell`、`pnpm view`，没有设置隐藏标志，Windows 给每个控制台程序开了一个窗口。

| 原来 | 现在 | 方式 |
| --- | --- | --- |
| `where.exe pnpm` | `pathutil::executable` | 读 `PATH` + `PATHEXT` 拼路径，文件系统检查，不启动进程 |
| `netstat -ano` | `native_ports::listener_pid` | IP Helper `GetExtendedTcpTable` |
| `powershell Get-PSDrive` | `GetDiskFreeSpaceExW` | Win32，无进程 |
| `pnpm view <pkg> --json` | `reqwest` 读 registry | 纯 HTTP GET，版本缓存 15 分钟 |
| `pnpm config get registry` | 读 `.npmrc` | profile / 用户目录 |
| `node -v` | 每进程一次 | 结果缓存，只在进程内首次调用 |
| `curl /health` | `TcpStream::connect_timeout` | 端口探测 |

仍然保留的子进程只有两处，都经过 `spawn::hidden_command`（`CREATE_NO_WINDOW`；`.cmd` 垫片交给 `cmd.exe /C`）：

- **安装/回滚**：`pnpm install --frozen-lockfile`，这是真正写盘的动作；
- **git 跟踪的插件**：`git rev-parse` / `git pull`；
- **拉起 daemon**：`node scripts/open-artifact.mjs daemon ensure`（带隐藏标志）。

验收测试（`cargo test --lib dsh_plugins`）：

- `path_tests::resolves_tool_paths_without_shelling_out`：pnpm 解析成可执行的 `.cmd`/`.exe`；
- `window_visibility::pnpm_shim_leaves_no_console_host`：批处理垫片启动后不残留 conhost；
- `window_visibility::page_load_leaves_no_console_host`：清单与预演全程不产生控制台宿主。

---

## 7. 交互键位

| 键 | 动作 | 备注 |
| --- | --- | --- |
| `↑↓` / `j k` | 移动选择 | |
| `Tab` | 在表格 → 详情 → 按钮之间切焦点 | 焦点环随之移动 |
| `Space` | 勾选/取消勾选（多选） | 选择与焦点分离 |
| `Enter` | 打开详情 / 执行选中行动作 | |
| `p` | 预演 | |
| `u` | 安装选中 | |
| `a` | 安装全部（先弹计划） | 唯一实心强调按钮 |
| `s` | 切换安全模式（只装 patch、跳过预发布） | 状态显示在顶栏 |
| `r` / `F5` | 重新检查 | 运行中禁用并显示原因 |
| `x` | 回滚到最近快照 | 只读确认后执行 |
| `Ctrl+P` | 命令面板（所有动作 + 搜索插件） | 与桌面端一致 |
| `/` | 日志内搜索 | |
| `q` | 退出（运行中提示"任务仍在进行"） | |

对话框只用于**不可逆后果**：停 daemon、回滚、删除备份。常规确认（"安装 2 个更新？"）用底部内联操作条。

---

## 8. 与桌面端的对应

| TUI | 桌面端（Fluent） |
| --- | --- |
| 阶段条 | `Tabs`，激活态底边 2px `--primary` |
| 插件表 | `DataGrid` + `TableScrollRegion`，行高 36px，表头 12px 次文字 |
| 详情卡 | `Card`（`fluent-card`）+ 内嵌 `--surface-inset` |
| 底部快捷键 | 状态栏 12px 次文字，键名等宽 |
| 停机弹窗 | `AlertDialog`，主操作右对齐 |
| 命令面板 | `Command`（Ctrl+Shift+P），选中项左侧强调竖条 |
| 主题 | 跟随 `windows-theme.css` token；禁用 Inter/Roboto，正文 Segoe UI Variable / 微软雅黑 |

---

## 9. 验收

- [ ] `--plan --json` 在 9 个插件的真实 profile 上输出：类型、已装、候选、需停机、隔离期、锁变动。
- [ ] 模拟 `dsh-open-artifact` 0.19.1 → 0.19.2：停机 → 安装 → 拉起 → `/health` 通过，退出码 0。
- [ ] 模拟私服缺版本：安装失败 → 只回退该包 → 其余成功项保留，退出码 1，`state.json` 记录失败原因。
- [ ] 模拟 daemon 起不来：自动回滚到快照并拉起旧版本，log 明确写"已回滚"。
- [ ] 无 `--yes` 且无 TTY：纯文本模式输出同样的信息，不写日志文件。
- [ ] `--theme light|dark` 下颜色与本文映射表一致；高对比度下状态仍可读。
- [ ] 8 个插件全部已是最新时，`pnpm outdated` 返回空表仍能逐个确认（不再把 `{}` 当结论）。