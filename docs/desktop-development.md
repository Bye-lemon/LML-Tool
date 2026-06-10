# 桌面端开发说明（Tauri）

本文档说明**仓库根目录**下 Tauri 2 桌面端的结构、命令与扩展方式，便于维护与新增功能。项目以**根目录为主入口**，所有源码均位于根目录。

## 目录结构

```
.
├── src/                    # 前端（Vite）
│   ├── main.js             # 入口，挂载到 #app
│   ├── app.js              # 主布局：侧栏 + 主区，EC2/网络/导航/设置 的渲染与事件
│   ├── app/meta.js         # 主题、TOOLS、图标与配置变更事件名等元数据
│   ├── style.css           # 全局样式
│   └── index.html
├── src-tauri/              # Tauri 后端（Rust）
│   ├── src/
│   │   ├── lib.rs          # 主库：Tauri 命令注册、导航/网络/设置/MCP 等
│   │   ├── paths.rs        # ~/.lml-tool 下各配置文件路径
│   │   ├── audit.rs        # operations.log / mcp.log 审计写入
│   │   ├── ec2_model.rs    # EC2 配置 DTO（与 config 解析共用，避免模块循环）
│   │   ├── ec2.rs          # EC2 AWS 调用与 MCP/Tauri 共用实现
│   │   ├── mcp.rs          # 本机 MCP HTTP JSON-RPC 服务
│   │   ├── main.rs         # 入口：GUI 启动 或 仅应用网络并退出（子进程提权）
│   │   ├── config.rs       # ec2.toml 解析
│   │   ├── network.rs      # network.toml 解析与 netsh/nmcli 应用
│   │   └── samples/        # 配置示例 TOML（内置到二进制）
│   ├── Cargo.toml
│   ├── tauri.conf.json     # 窗口、构建、插件等
│   └── ...
├── package.json
├── package-lock.json
├── vite.config.js
└── README.md               # 根 README
```

- **配置目录**：所有读写均在 `~/.lml-tool/config.toml`（各功能对应一个段），见 [项目规范](项目规范.md) 与 [docs/配置/config.md](配置/config.md)。

## Tauri 命令一览

前端通过 `invoke("命令名", { 参数 })` 调用后端，以下为已注册命令及用途。

| 命令名 | 说明 | 前端用法示例 |
|--------|------|----------------|
| `get_config_dir` | 返回配置目录路径 | 设置页展示 |
| `load_ec2_config` | 加载 EC2 租户与机器配置 | EC2 页 |
| `load_nav_config` | 加载导航分组与链接 | 导航页 |
| `load_network_config` | 加载网络 profile 列表 | 网络页 |
| `list_network_interfaces` | 列出本机网卡名 | 网络页下拉 |
| `apply_network_profile` | 应用指定网络 profile（Windows 会提权） | 网络页「应用」 |
| `list_ec2_instances` | 按租户查询实例列表（含状态、类型、IP） | EC2 页表格 |
| `start_ec2_instance` | 开机 | EC2 页 |
| `stop_ec2_instance` | 关机（含 force） | EC2 页 |
| `open_url` | 在系统默认浏览器打开 URL | 导航页、链接 |
| `init_config_dir` | 创建配置目录并写入默认 `config.toml` | 设置页 |
| `list_config_files` | 允许的配置虚拟文件名列表（含 `config.toml`） | 设置页 |
| `list_config_samples` | 内置配置示例（id/name/for_file/content） | 设置页 |
| `read_config_file` | 读配置片段或完整 `config.toml` | 设置页编辑 |
| `write_config_file` | 合并写入片段或覆盖完整 `config.toml` | 设置页保存 |
| `sync_pdf_read_allowlist` | 将路径登记为当前唯一可读 PDF（须为真实 `.pdf`） | PDF 页在对话框/拖拽获得路径后、调用 `read_file_as_base64` 之前 |
| `read_file_as_base64` | 读取已登记路径的 PDF 为 base64（有大小上限） | PDF 查看器 |
| `pick_pdf_file` | 原生文件选择并登记允许路径 | PDF 页兜底选文件 |

新增命令时需在 **lib.rs** 中：1）实现 `#[tauri::command] fn ...`；2）在 `tauri::generate_handler![..., 新命令]` 中注册。

## 前端与后端分工

- **前端**（`src/app.js` 等）：侧栏切换、页面渲染、表单与按钮事件、调用 `invoke(...)` 获取数据或执行操作。
- **后端**（Rust）：读写在 `~/.lml-tool/` 的 TOML、调用 AWS EC2 API、执行 netsh/nmcli、通过 `tauri_plugin_opener` 打开 URL。**不**调用任何 Python 或外部 CLI。

## 如何扩展新功能（例如新增「某工具」）

1. **配置**（若需要）：在 `docs/配置/` 下新增配置规范；若需新配置段，在 `unified_config.rs` 的 `SECTION_VIRTUAL_FILES`、`read_section` / `write_section` 与 `is_allowed_config_file` 中注册虚拟文件名（如 `foo.toml`）。
2. **后端**：在 `lib.rs`（或新 mod）中实现 `#[tauri::command]`，并在 `invoke_handler![]` 中注册。
3. **前端**：在 `src/app/meta.js` 的 `TOOLS` 中增加一项，在 `app.js` 的 `switchTool` 中增加分支并实现对应 `renderXxx(mainEl)`，在 `renderXxx` 内按需 `invoke("新命令名", args)`。

## 开发与构建

- **开发**：在仓库根目录执行 `npm install` 与 `npm run tauri dev`。前端改完热更新；Rust 改完需重新运行一次。
- **构建**：在仓库根目录执行 `npm run tauri build`。可执行文件在 `src-tauri/target/release/`；Windows 可安装包在 `target/release/bundle/nsis/*-setup.exe`（NSIS）与 `bundle/msi/*.msi`（MSI）。

更多运行环境与配置说明见根目录 [README.md](../README.md)。
