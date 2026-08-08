# 工具链（Node / Python / Bun / Git / nvm）

lml-tool **工具链** 页用于只读诊断本机 Node、Python、Bun、Git 生态与包管理器配置，不替代各工具自身的安装程序。

## Node 生态

入口：**工具链 → Node**

### 项目目录检测

选择含 `.npmrc` 的项目目录后，Registry 溯源表会出现 **project .npmrc** 层。未选择时仅检测全局与用户级配置。

路径会保存在 `localStorage`（键 `lml-tool-node-project-dir`），可点击「清除」恢复全局检测。

Registry 优先级（高 → 低）：

1. 用户环境变量（如 `NPM_CONFIG_REGISTRY`）
2. 用户 `~/.npmrc`
3. 项目 `.npmrc`（需选择项目目录）
4. `npm config get registry`

### nvm-windows 集成

**仅 Windows + nvm-windows**。本应用：

- **做**：检测 NVM_HOME / NVM_SYMLINK、解析 `nvm list`、受控执行 `nvm use <version>`
- **不做**：`nvm install` 下载 Node、修改系统 PATH、替代 nvm 安装流程

切换版本后：

- 当前 Tauri 进程内 `node -v` 可能**不会立即变化**
- 请**新开终端**验证，再在 Node 页点击「重新检测」

若 `node` 仍在 `Program Files` 等独立安装路径下，页面会提示 PATH 冲突。

CLI：

```bash
lml-tool toolchain node detect [--project-dir .] [--json]
lml-tool toolchain node nvm list [--json]
lml-tool toolchain node nvm use --version 22.11.0 [--yes] [--json]
```

## Python 生态

入口：**工具链 → Python**

- 列出 `py -0p` / `where python` 检测到的安装
- **设为首选**：将所选 Python 的 `Scripts` 与安装目录前置到**用户 PATH（HKCU）**，并写入 `~/.lml-tool/config.toml` 的 `[toolchain.python] preferred_path`
- pip 对比基于**首选 Python**（非 PATH 中第一个 `python`）
- **pip / uv / poetry / virtualenv** 工具卡片与 PATH 中 `pip` vs `python -m pip` 对比
- PyPI 索引溯源：`PIP_INDEX_URL`、pip.ini、uv.toml 等
- Microsoft Store 别名会单独标注，**不可**设为首选

配置示例（也可在 Python 页点击「设为首选」自动写入）：

```toml
[toolchain.python]
preferred_path = "C:\\Python312\\python.exe"
```

设为首选后请**新开终端**运行 `python -V` / `pip -V` 验证，再在页面点击「重新检测」。当前 Tauri 进程内 PATH 会立即更新，已打开的终端不会。

CLI：

```bash
lml-tool toolchain python detect [--project-dir .] [--json]
lml-tool toolchain python use --path "C:\Python312\python.exe" [--yes] [--json]
lml-tool toolchain python install --tool uv [--yes] [--json]
```

## Bun 生态

入口：**工具链 → Bun**

- 检测 `bun` / `bunx` 版本与路径
- 选择含 `bunfig.toml` 的项目目录后，Registry 溯源表会出现 **project bunfig.toml** 层
- Registry 优先级（高 → 低）：
  1. `BUN_CONFIG_REGISTRY` 环境变量
  2. 用户 `~/.bunfig.toml`
  3. 项目 `bunfig.toml`（需选择项目目录）
  4. `bun pm config get registry`

路径会保存在 `localStorage`（键 `lml-tool-bun-project-dir`）。

CLI：

```bash
lml-tool toolchain bun detect [--project-dir .] [--json]
```

## Git 工具链

入口：**工具链 → Git**

- 检测 `git` 版本与路径、`gh` CLI（若已安装）
- 只读展示全局 `user.name` / `user.email`
- 列出 `~/.ssh/*.pub` 公钥**文件路径**（不读取私钥或公钥内容）
- 可选只读配置：`core.autocrlf`、`init.defaultBranch`

CLI：

```bash
lml-tool toolchain git detect [--json]
```

## 与镜像 / 环境变量的关系

| 能力 | 入口 |
|------|------|
| 写入 HKCU 环境变量 profile | **环境变量** 页 |
| 应用镜像 preset（env / file / both） | **镜像加速** 页 |
| 只读对比当前值与期望 | 工具链 + 镜像加速 |

应用 env profile 或镜像 preset 后，请**新开终端**再安装包。

## 相关文档

- [镜像加速](./mirrors.md)
- [环境变量](../settings/env)（设置内配置 `[env.*]` 段）
