# lml-tool

个人工具箱：基于 **Tauri 2** 的跨平台桌面端，提供 **EC2** 管理、**网络** profile 切换、**网页导航** 等功能。配置统一存放在 `~/.lml-tool/`。

**本仓库以根目录为主入口**，克隆后从根目录阅读文档与执行开发/构建命令。

## 快速开始

### 前置要求

- [Node.js](https://nodejs.org/)（建议 18+）
- [Rust](https://www.rust-lang.org/tools/install)
- [Tauri 依赖](https://v2.tauri.app/start/prerequisites/)（如 Windows 上需 WebView2）

### 开发运行

在**项目根目录**执行：

```powershell
npm install
npm run tauri dev
```

首次会编译 Rust 并启动前端开发服务器；修改前端会热更新，修改 Rust 后需重新运行上述命令。

### 测试

```powershell
npm test
cd src-tauri; cargo test --lib
```

### 构建安装包（含 Windows 可安装包）

在**项目根目录**执行：

```powershell
npm run tauri build
```

构建完成后，Windows 可安装包与可执行文件位于 **`src-tauri/target/release/bundle/`**：

| 类型 | 路径 | 说明 |
|------|------|------|
| **NSIS 安装程序** | `bundle/nsis/lml-tool_0.1.0_x64-setup.exe` | 推荐：双击即可安装，带开始菜单快捷方式与卸载项 |
| **MSI 安装程序** | `bundle/msi/lml-tool_0.1.0_x64_en-US.msi` | 企业/组策略部署用（需在 Windows 上构建） |
| **免安装 exe** | `release/lml-tool.exe` | 单文件，可直接运行，不写入注册表 |

将 `nsis` 目录下的 `*-setup.exe` 分发给用户即可在 Windows 上安装使用。首次构建会编译 Rust 与前端，耗时较长。

## 项目结构

| 路径 | 说明 |
|------|------|
| **/**（根目录） | 项目主入口，桌面应用源码即位于根目录 |
| **src/** | 前端（Vite）代码 |
| **src-tauri/** | Tauri 后端（Rust）与配置 |
| **docs/** | 项目规范与配置说明文档 |
| **docs/配置/** | 各子功能配置规范（EC2、网络、导航） |

更多桌面端说明与扩展方式见 **[docs/desktop-development.md](docs/desktop-development.md)**。

## 配置文件

所有配置位于 **`~/.lml-tool`**（Windows 为 `%USERPROFILE%\.lml-tool`），每个功能对应一个 TOML 文件：

| 功能 | 配置文件 | 说明 |
|------|----------|------|
| EC2 | `ec2.toml` | 租户与 AWS 凭证、机器列表；开机、关机、强制关机、状态查询 |
| 网络 | `network.toml` | 网络 profile（DHCP/固定 IP、DNS），应用时在界面选择网卡 |
| 代理 | `proxy.toml` | 本地代理 profile（仅 Windows），应用/关闭系统代理 |
| 导航 | `nav.toml` | 分组与链接，点击在浏览器打开 |

配置格式与字段说明见 **docs/配置/**：

- [EC2 配置规范](docs/配置/ec2.md)
- [网络配置规范](docs/配置/network.md)
- [本地代理配置规范](docs/配置/proxy.md)
- [导航配置规范](docs/配置/nav.md)

## 开发与规范

- 开发流程、目录约定、Tauri 命令与前端调用方式见 **[docs/desktop-development.md](docs/desktop-development.md)**。
- 项目协作与配置约定见 **[docs/项目规范.md](docs/项目规范.md)**。
