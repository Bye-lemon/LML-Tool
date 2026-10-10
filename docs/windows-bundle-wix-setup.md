# Windows 打包：本地 WiX 手动配置

当 GitHub 访问不畅、无法自动下载 WiX 时，可手动下载并放到指定目录，Tauri 会优先使用本地已有工具，不再尝试下载。

## 1. 下载 WiX 3.14 二进制包

- 官方下载：<https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip>
- 若 GitHub 无法访问，可从镜像或其它渠道获取同名 `wix314-binaries.zip`。

## 2. 解压到 Tauri 期望的目录

Tauri 2.x 查找的路径为：

```text
%LocalAppData%\tauri\WixTools314
```

即：

```text
C:\Users\<你的用户名>\AppData\Local\tauri\WixTools314
```

**操作步骤：**

1. 在资源管理器地址栏输入 `%LocalAppData%` 回车。
2. 进入后若没有 `tauri` 文件夹，新建一个。
3. 在 `tauri` 下新建文件夹 `WixTools314`。
4. 解压 `wix314-binaries.zip`。
   - 若解压后**直接**得到 `candle.exe`、`light.exe` 等文件：把这些文件（及同目录的 dll 等）**全部复制**到 `WixTools314` 中。
   - 若解压后得到的是**一个子文件夹**（例如 `wix314`），则打开该子文件夹，把其**内部**的 `candle.exe`、`light.exe` 等所有文件复制到 `WixTools314` 中。

**最终应满足：**  
在 `...\AppData\Local\tauri\WixTools314\` 下能直接看到 `light.exe`、`candle.exe` 等，例如：

```text
...\AppData\Local\tauri\WixTools314\light.exe
...\AppData\Local\tauri\WixTools314\candle.exe
...\AppData\Local\tauri\WixTools314\（其它 dll 等）
```

## 3. 验证

在 PowerShell 中执行：

```powershell
& "$env:LocalAppData\tauri\WixTools314\light.exe" -?
```

若能看到 light 的帮助信息，说明路径和内容正确。

## 4. 打包

在项目根目录执行：

```powershell
npm run tauri build
```

或只打 Windows 安装包：

```powershell
npm run tauri build -- --bundles msi
```

Tauri 会检测到本地已存在 `WixTools314`，不再从 GitHub 下载。

---

## 若 productName 为中文导致 light.exe 失败

当 `tauri.conf.json` 里的 `productName`、`shortDescription` 等包含中文时，WiX 默认代码页不支持，会报错 `failed to run ... light.exe`（或 LGHT0311 编码错误）。

**解决：** 在 `bundle.windows` 下增加 `wix.language`，例如：

```json
"windows": {
  "wix": {
    "language": "zh-CN"
  }
}
```

这样 MSI 使用中文代码页，即可正常打包。

---

## MSI：可选 CLI PATH（WiX 自定义页）

MSI 安装包在「选择安装目录」之后会显示 **命令行 PATH** 页面，用户可勾选「将安装目录添加到 PATH」。相关文件：

| 文件                                      | 作用                                                          |
| ----------------------------------------- | ------------------------------------------------------------- |
| `src-tauri/windows/wix/main.wxs`          | 基于 Tauri 模板的自定义安装 UI 流程                           |
| `src-tauri/windows/wix-cli-fragment.wxs`  | 条件 PATH 组件（`lml-tool.exe` 由 Tauri 打包 `[[bin]]` 提供） |
| `src-tauri/windows/wix-cli-ui.wxs`        | 可选 PATH 对话框与 `ADDCLIINSTALLDIRTOPATH` 属性              |
| `src-tauri/windows/wix/locales/zh-CN.wxl` | 中文安装向导文案                                              |

静默安装示例（将路径替换为本次成功构建的实际 MSI 文件；此示例针对当前源码的 WiX 配置，不表示已发布版本支持相同属性）：

```powershell
msiexec /i "C:\path\to\actual-installer.msi" ADDCLIINSTALLDIRTOPATH=1
```

可下载版本及实际附件名称见 [README：Windows 下载与安装](../README.md#windows-下载与安装)。本地构建产物与 GitHub 已发布安装包需分别核对。

---

## 可选：使用 GitHub 镜像（不手动放 WiX 时）

若希望仍由 Tauri 自动下载、只是换镜像源，可在打包前设置环境变量（二选一或组合使用）：

```powershell
# 使用镜像站（示例：ghproxy）
$env:TAURI_BUNDLER_TOOLS_GITHUB_MIRROR = "https://ghproxy.com/https://github.com"

# 或使用自定义模板（<owner> <repo> <version> <asset> 会被替换）
$env:TAURI_BUNDLER_TOOLS_GITHUB_MIRROR_TEMPLATE = "https://mirror.example.com/<owner>/<repo>/releases/download/<version>/<asset>"
```

然后再执行 `npm run tauri build`。
