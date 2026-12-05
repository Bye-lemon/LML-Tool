# herdr 集成方案：工具箱作为 herdr 的第二个客户端

> 状态：设计稿（2026-11-24）。基于本机实测 herdr-core 0.1.22 与仓库现状。
> 结论：**能集成，且这是 herdr 官方给的主路径**。真正决定成本的不是「做 UI」，是「要不要真终端」。

## 1 结论

1. herdr 的架构本来就是「无头运行时 + 若干客户端」。herdr-core 不画任何东西，herdr-app 只是它的一个客户端；官方文档原话：*"The Herdr app is one client. The same API is open to yours."*
2. 因此「只做 UI、站在 herdr-app 的位置」不是取巧，是它设计出来给人走的路。我们不需要重写运行时。
3. 我们要补的不是 UI——是 **MCP**。herdr 没有 MCP（全二进制扫描无实现），而工具箱已有 MCP 服务端与 CLI。
4. 成本分水岭在**数据面**：读状态、发指令走 JSON-RPC 行协议，今天已实测跑通；终端字节流要 framed 通道，协议不在公开 schema 里。

## 2 实测证据（本机，2026-11-24）

| 事实 | 证据 |
|---|---|
| 运行时是守护进程，客户端可多开 | `hc server status` → pid/uptime/holders[]/live=14 |
| 客户端 API 是 JSON-RPC 2.0 行协议 | `hc schema` → OpenRPC 1.3.2，36 个方法，protocol generation 1 |
| 第三方进程能直接驱动 API | 本机用 Node 拉起 `hc connect`，`hello` → 返回 methods/features/version；`terminal.list` → 14 个终端的完整元数据 |
| 文本镜像可用 | `terminal.read(lines=0)` → `{complete:true,how:"screen",text:"PS D:\\2027战略>"}` |
| 事件订阅在 plain 模式可用（无 channel） | `events.subscribe` → `{seq:105,channel:null,terminals:15}`，之后仅收通知 |
| 终端数据面必须 framed | plain 模式 `terminal.attach` → `{code:-32000,kind:"needs_framed"}` |
| framed 切换点在 hello 回包之后 | `hello{framed:true}` 的回复仍是行 JSON（930B），之后连接改走帧，再发行 JSON 无回包 |
| 布局不是 core 的概念 | 36 个方法里没有 space/tab/pane/layout；只有 terminal/machine/file/doc/events |
| 布局可持久化 | core 提供 `doc.get/doc.set`（带 version 的小型 KV），供客户端存自己的状态 |
| 两个二进制均 Apache-2.0 | `LICENSE` 与 THIRD-PARTY-NOTICES 随包分发 |

传输端点：命名管道 `\\.\pipe\herdr-core-<用户>-<shard>.sock`（本机 shard=default）。`hc connect` 把同一 API 代理到 stdin/stdout。

## 3 架构

```
       ┌─────────────── 我们的进程（lml-tool-desktop） ───────────────┐
       │  React 页面 /herdr            Tauri commands + events        │
       │      │ 布局(space/tab/pane)        │                          │
       │      └──────────────┬──────────────┘                          │
       │              src-tauri/src/herdr/  （连接、重连、方法封装、事件泵）
       │        ┌────────────┴─────────────┐                           │
       │     MCP 出口                    CLI 出口                      │
       │  mcp/catalog.rs + tools.rs    bin/lml-tool.rs                │
       └────────────┬──────────────────────────────────────────────────┘
                    │ JSON-RPC 2.0 / 行分隔 / plain 模式
             ┌──────┴───────┐
             │ hc connect   │  ← 一个常驻子进程，唯一传输通道
             └──────┬───────┘
                    │ 命名管道
             ┌──────┴───────────────┐
             │ herdr-core 守护进程   │  ← 用户已装，单例，自更新
             │  terminals / machines │
             └──────────────────────┘
```

数据流：
- **看板**：`events.subscribe` 拿快照+seq → 通知到达后节流调 `terminal.list` / 选中项的 `terminal.read`。
- **操作**：`terminal.send` / `keys` / `interrupt` / `run` / `kill`。
- **真终端（二期）**：`hello{framed:true}` → `terminal.attach` → 帧通道承载字节流，xterm.js 渲染。

## 4 能力边界（这条决定工期）

| 能力 | 通道 | 状态 | 用途 |
|---|---|---|---|
| 列终端/读屏/详情 | plain JSON-RPC | 已验证 | 状态看板、进度播报、MCP 读工具 |
| 发文本/按键/打断/启停/等待 | plain JSON-RPC | 已验证（同协议） | 编排、催办、接管指令 |
| 事件订阅 | plain（通知） | 已验证 | 看板实时刷新 |
| 跨机 exec/file | plain JSON-RPC | 未测 | 暂不暴露 |
| **终端字节流渲染** | **framed 通道** | **未验证** | 只能放在二期 |

framed 帧格式未公开：OpenRPC 只描述了"hello 之后转 framed、channel 承载字节、CREDIT 做流控"，没有帧头布局。要拿到它只有两条路：读 herdr-core 源码（Apache-2.0，公开）自行实现，或绕开。

## 5 五个决策

**D1 不自建 CLI。** `hc` 已是官方 CLI，覆盖全部动作，且模型训练里见过。我们再造一套 `lml-tool herdr run/send/read` 是重复实体。CLI 出口只加粘合动词：`lml-tool herdr open`（打开页面）、`lml-tool herdr mcp-config`（打印客户端配置片段）。

**D2 布局归我们，不进 core。** space/tab/pane 只存在于客户端。存到工具箱自己的配置（`~/.lml-tool`），不用 `doc.*`。理由：布局是呈现层状态，单一客户端共享无收益，而 `doc.*` 的版本冲突要额外处理。
代价：与 herdr-app 不共享布局。若将来要共享，再迁到 `doc.*`。

**D3 不捆绑 core，优先复用已装。** herdr-core 是单例守护进程且自更新；捆绑一份会和用户已装的版本抢生命周期。做法：探测已装的 `hc` → 读 `server status` 的 version → 与兼容矩阵比对；缺失时走官方安装脚本（工具箱「工具管理」已有安装动作的形态）。仅当要求"离线可用"时才用 Tauri `externalBin` 附一份兜底。

**D4 传输只用 `hc connect`。** 不直连命名管道。理由：命名管道名带用户与 shard，版本与未来远端传输都会变；`hc connect` 是官方写明的接缝（*"Speak the protocol over stdin/stdout"*），且同一份实现可复用于 `hc connect --session` 与 ssh 远端。代价：多一个约 10 MB 的子进程。

**D5 MCP 按决策粒度裁剪，不照搬 36 个方法。** schema 是给"建客户端的人"看的，模型需要的是"一次决策一步"。见 §6。

## 6 MCP 工具面（11 个）

按生命周期分组，与 core 的 36 个方法一一有归属，无遗漏：

| 组 | 工具 | 映射 | 门禁 |
|---|---|---|---|
| 观察 | `herdr_status` | server.status | — |
| 观察 | `herdr_list_terminals` | terminal.list（可按 labels/state 过滤） | — |
| 观察 | `herdr_get_terminal` | terminal.get | — |
| 观察 | `herdr_read_terminal` | terminal.read | — |
| 投递 | `herdr_run` | terminal.run | **confirm** |
| 投递 | `herdr_send` | terminal.send | — |
| 投递 | `herdr_keys` | terminal.keys | — |
| 推进 | `herdr_wait` | terminal.wait | — |
| 推进 | `herdr_interrupt` | terminal.interrupt | — |
| 终止 | `herdr_kill` | terminal.kill / rm | **confirm** |
| 跨机 | `herdr_machines` | machine.list（只读） | — |

不进 MCP：`terminal.attach`（数据面，UI 专用）、`file.*` / `machine.exec`（工具箱已有 pwsh/MCP 通道，重复）、`doc.*`（布局状态）、`machine.add|exec|rm`（高危跨机执行，默认不暴露）。

落点（实测确认，改动 4 处）：
- `src-tauri/src/mcp/catalog.rs`：`herdr_tool_ids: ("herdr", "常驻终端")` 追加进 `tool_catalog!`；`input_schema_for` 补分支
- `src-tauri/src/mcp/catalog.rs` 测试 `category_slices_cover_all_tool_ids`：计数加一项
- `src-tauri/src/mcp/tools.rs`：`handle_tools_call` 加 11 个 match 臂
- 设置页 `McpSettings.tsx`：分类 tab 由 catalog 自动生成，无需改

安全：沿用现有 `mcp_auth_token` + `127.0.0.1` 绑定 + Host 校验 + `mcp.log` 审计；`herdr_run` 等于任意命令执行，必须过 confirm，与 `toolchain_install` 同级。

## 7 UI

页面 `/herdr`，侧栏落在「Agent 管理」组（现有：会话分析 / Skill 管理 / Harness 配置）。

**一期（监视板，控制面）**
- 左：终端列表。按 herdr 自己的状态分组——`working` / `blocked` / `needs-you` / `done` / `idle`。状态来自 OSC 7501（程序自报，非截屏猜测），这是长程 Agent 看板的核心价值：一眼看出哪个卡住等人。
- 中：选中终端的文本镜像（`terminal.read`）+ 发送框 + interrupt/kill。
- 右：元数据（cwd、argv、pid、labels、turn、创建时间、foreground）。
- 顶：服务卡（core 版本、uptime、live 数、holders），即"herdr 出现在服务中"。
- 刷新：订阅通知 → 节流 1s 增量，不做轮询。

**二期（真终端，数据面）** 二选一：

| 路线 | 做法 | 成本 | 代价 |
|---|---|---|---|
| A 帧协议 | 读 herdr-core 源码实现 framed 帧头 + CREDIT 流控，xterm.js 渲染 | 5–8 人日 + 版本漂移维护 | 协议随版本变，须跟版本矩阵 |
| B PTY 套壳 | 每个 pane 在自有 ConPTY 里跑 `hc attach <t>`，ANSI 交给 xterm.js | 3–4 人日 | 每 pane 多一个进程（约 10–40 MB），多一层输入链路 |

推荐 B：不碰未公开协议，维护成本与版本无关。若将来 pane 数上到 20+ 再评估 A。

**不做**：herdr-app 的 layouts 文件格式、keys/mods 编辑器。需要接管时打开 herdr-app 即可，我们只做"看与催"。

## 8 分期与工作量

| 期 | 内容 | 人日 | 完成判据 |
|---|---|---|---|
| P0 | 直连探测（已完成大半） | 0.5 | 剩余三项待验，见 §10 |
| P1 | `src-tauri/src/herdr/` 客户端：连接、重连、方法封装、事件泵、Tauri command 面 | 2–3 | `cargo test` + 一个 `herdr status` 命令跑通 |
| P2 | MCP 11 工具 + CLI 薄壳 | 1 | 从 MCP 客户端真实调用 list/send/read |
| P3 | UI 一期 | 4–5 | 看板能显示真实终端状态并发送成功 |
| P4 | UI 二期（路线 B） | 3–4 | xterm 渲染真实终端并可输入 |
| P5 | 打包与治理：工具管理探测项、兼容矩阵、NOTICE、设置开关 | 1–2 | 安装包内含许可与探测页 |

P1–P3 合计 7–9 人日，是"能看能催"的最小闭环；P4 之后才是"能接管"。

## 9 风险

| 风险 | 可能性 | 影响 | 处置 |
|---|---|---|---|
| framed 帧格式随版本漂移 | 高 | 二期返工 | 路线 B 绕开；A 只在必要时走 |
| 版本错配（core 自更新） | 高 | 连接失败或方法缺失 | 用 `hello` 的 methods/features 做能力协商，不写死版本；UI 显示版本 |
| 双客户端同 terminal 争输入 | 中 | 指令被吞或重复 | P0 待验；若冲突，UI 默认 observe，接管需显式按钮 |
| `herdr_run` 等于任意命令执行 | — | 安全面 | confirm 门 + token + 127.0.0.1 + 审计 |
| 用户未装 core | 中 | 页面空白 | 工具管理里加探测项 + 安装动作，页面显示"未连接"而非报错 |

## 10 待验清单（P0 收尾）

1. 两个客户端同时 attach 同一 terminal：core 是广播（多 viewer）还是独占？
2. `hc connect --session` 与多 session 的语义，我们是否需要。
3. herdr-app 仓库可复用的程度（本机网络受限，只拿到 SPA 壳；标题为 "herdr desktop app"）。
4. `terminal.wait` 在无状态普通程序上的行为（文档说等退出，需实测超时语义）。
