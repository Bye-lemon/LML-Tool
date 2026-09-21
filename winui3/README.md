# 英平工具箱（WinUI 3）

Windows 11 **Fluent Design** 原生桌面应用：Mica 窗口材质、NavigationView、SettingsCard / InfoBar / CommandBar 等 WinUI 控件。配置兼容现有 lml-tool 的 `%USERPROFILE%\.lml-tool\config.toml`。

本批实现核心工具；视觉实验室等在导航中可见，进入后显示「即将推出」。

## 设计

| 项 | 实现 |
|----|------|
| 窗口材质 | `MicaBackdrop`（`MicaKind.Base`）；不支持 Mica 时回退 Desktop Acrylic |
| 标题栏 | `ExtendsContentIntoTitleBar` + 自定义 `AppTitleBar` |
| 导航 | `NavigationView` 左栏，分组与 lml-tool 侧栏一致 |
| 控件 | SelectorBar、CommandBar、InfoBar、SettingsExpander、ContentDialog |
| 主题 | 跟随系统 / 浅色 / 深色（WinUI `RequestedTheme`） |
| 禁止 | Geist 灰阶、Dracula、装饰性渐变 — 本应用走系统 Fluent 色板 |

## 本批功能

- 主页（工具卡片 + 搜索）
- EC2 租户 / 实例列表，开机、关机、重启（AWS Query + SigV4）
- 本地代理（系统 Internet Settings）与网卡剖面（netsh）
- 用户级环境变量 profile
- 工具链检测（Node / Python / Bun / Git / PATH）
- 端口监听列表与结束进程
- 网页导航
- 设置（主题、MCP 端口、完整 TOML 编辑）

配置目录仍为 `~/.lml-tool/`，可与仓库根目录的 Tauri 版共用同一份 `config.toml` 与凭据管理器条目（服务名 `lml-tool`）。

## 在 Windows 上构建

需要：

- Windows 11（推荐；Windows 10 回退 Acrylic）
- [Visual Studio 2022](https://visualstudio.microsoft.com/)，工作负载 **WinUI application development** / Windows 应用 SDK
- .NET 8 SDK

```powershell
cd winui3
dotnet restore YingpingToolbox.sln
dotnet test YingpingToolbox.Core.Tests\YingpingToolbox.Core.Tests.csproj
dotnet build YingpingToolbox.App\YingpingToolbox.App.csproj -c Release -r win-x64
```

产物为免包装（unpackaged）exe：`YingpingToolbox.App\bin\Release\net8.0-windows10.0.22621.0\win-x64\YingpingToolbox.exe`。

在 Visual Studio 中打开 `YingpingToolbox.sln`，将 **YingpingToolbox.App** 设为启动项目后 F5。

> 云端 / Linux CI 只能编译并测试 `YingpingToolbox.Core`（net8.0）。WinUI 工程仅能在 Windows 上 build。

## 解决方案结构

```
winui3/
├── YingpingToolbox.sln
├── YingpingToolbox.Core/          # 配置解析、Windows 系统服务、AWS SigV4（可在 Linux 测）
├── YingpingToolbox.Core.Tests/
└── YingpingToolbox.App/           # WinUI 3 + Windows App SDK 1.6
```
