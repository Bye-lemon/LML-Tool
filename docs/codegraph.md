# CodeGraph 工作区代码定位

本仓库将 `@colbymchenry/codegraph` 固定为开发依赖，通过本地符号索引查询 TypeScript / React 和 Rust 的定义、调用关系及修改影响。它不进入桌面应用运行时或安装包。

## 初始化与更新

```powershell
npm install
npm run codegraph:init
npm run codegraph:status
```

统一入口为 `scripts/codegraph.mjs`。CLI 和 MCP 都使用 `.codegraph-workspace/`，保留机器上已有的旧 `.codegraph/` 索引；索引和缓存已加入 Git 忽略规则。入口关闭 CodeGraph 遥测和运行期间的自动下载，依赖通过正常的 `npm install` 安装。

索引遵循 `.gitignore`，排除依赖目录、构建产物、测试输出和本地缓存。修改文件、拉取代码或切换分支后，未连接 MCP 时执行：

```powershell
npm run codegraph:sync
```

## 常用定位

PowerShell 下转发 `--json`、`--file` 等选项时使用 `npm.cmd`，避免 npm 的 PowerShell 入口吞掉选项。

```powershell
# 定义搜索
npm.cmd run codegraph -- query HomePage
npm.cmd run codegraph -- query apply_environment_scene --json

# 定义、调用者和被调用者上下文
npm.cmd run codegraph -- node apply_environment_scene
npm.cmd run codegraph -- callers apply_environment_scene
npm.cmd run codegraph -- callees apply_environment_scene

# 相关入口和修改影响
npm.cmd run codegraph -- explore environment scene
npm.cmd run codegraph -- impact apply_environment_scene

# 查看文件符号分布
npm.cmd run codegraph -- node --file src/pages/HomePage.tsx --symbols-only
```

CodeGraph 是静态定位辅助。字符串形式的 Tauri `invoke`、命令注册宏、Rust 跨模块重导出、动态分发及运行时行为可能没有完整调用边。图谱中没有调用者不代表代码没有被使用；此时结合 `rg` 核对命令名、`src/lib/tauri-commands.ts` 和 `src-tauri/src/lib.rs`，最终以当前源码与测试为准。

## Codex 项目级 MCP

`.codex/config.toml` 通过 `node` 直接启动 `scripts/codegraph.mjs` 的本地 STDIO 服务，省去 `cmd.exe` 和 npm 启动层。配置中的脚本和项目路径使用绝对路径；移动仓库后需同步更新。使用项目内安装的固定版本，不依赖全局 `codegraph` 命令。脚本创建 CodeGraph 子进程时显式设置 `windowsHide: true`；此选项不控制 Codex 创建最外层 Node 进程的方式。

配置生效后，CodeGraph MCP 启动时会同步索引，并在服务存活期间监视源码变更。没有活动 MCP 服务时不会持续后台监视，使用上面的 `codegraph:sync` 手动刷新。

新增项目级 MCP 配置后，在已信任此项目的 Codex 中重新加载 MCP 或重新打开项目，再检查 `codegraph` 连接状态。当前会话尚未加载新工具时，可以立即使用 CLI 查询。

## 故障定位

- 提示依赖未安装：在项目根目录执行 `npm install`。
- 提示平台运行包缺失：确认安装时没有使用 `--omit=optional`，并重新执行 `npm install`。
- 查询结果陈旧：执行 `npm run codegraph:sync`，再检查 `npm run codegraph:status`。
- 结果为空：确认符号名称、语言与索引状态，用 `rg` 验证源码；中文功能名不一定对应英文符号名。

参考：[CodeGraph CLI](https://colbymchenry.github.io/codegraph/reference/cli/)；[Codex 官方 MCP 配置说明](https://developers.openai.com/codex/mcp)。
