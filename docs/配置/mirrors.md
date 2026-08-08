# 镜像加速（config.toml · mirrors 段）

配置路径：**`~/.lml-tool/config.toml`** 中的 `[mirrors.*]`（虚拟文件 `mirrors.toml`）。

与 `[env.*]` 的分工：

| 层级 | 配置段 | 作用 |
|------|--------|------|
| 环境变量 | `[env.npm]` / `[env.pip]` / `[env.uv]` / `[env.goproxy]` 等 | 写入 HKCU 用户环境变量，由 **环境变量** 页管理 |
| 镜像 preset | `[mirrors.presets]` / `[mirrors.active]` | 定义白名单 URL 与期望生效项 |
| 文件写入开关 | `[mirrors.files]` | 是否允许 lml-tool 修改 `.npmrc`、`pip.ini`、Maven `settings.xml` 等 |

**镜像加速** 页应用 preset 时可选择作用域：`env` | `file` | `both`。应用结果会展示逐步 steps（env 层 / file 层及 skip/fail 详情）。

## 配置完整性检测

若 `config.toml` 缺少必要段（例如无 `[mirrors.presets]`、无 `[env.goproxy]`），应用 preset 时 env 或 file 层可能被跳过。镜像页顶部会显示 Alert，引导至 **设置 → 镜像** 补全配置。

本应用**不会**自动 merge 进现有 config，避免覆盖用户配置；请手动合并 [`samples/mirrors.toml`](../../src-tauri/src/samples/mirrors.toml) 或示例片段。

## rustup 等只读生态

`rustup` 等生态行 `writable=false`，无法在此页直接 apply preset。请前往 **环境变量** 页切换对应 profile（Badge：**需在环境变量页切换**）。

## 示例

```toml
[mirrors.presets]
npm_official = "https://registry.npmjs.org"
npm_npmmirror = "https://registry.npmmirror.com"
pip_official = "https://pypi.org/simple"
pip_tuna = "https://pypi.tuna.tsinghua.edu.cn/simple"
pip_trusted_tuna = "pypi.tuna.tsinghua.edu.cn"
goproxy_cn = "https://goproxy.cn,direct"
goproxy_direct = "direct"
maven_central = "https://repo.maven.apache.org/maven2"
maven_aliyun = "https://maven.aliyun.com/repository/public"
cargo_official = "https://index.crates.io/"
cargo_rsproxy = "sparse+https://rsproxy.cn/index/"
gradle_official = ""

[mirrors.active]
npm = "npm_npmmirror"
pip = "pip_tuna"
goproxy = "goproxy_cn"
cargo = "cargo_rsproxy"

[mirrors.files]
npmrc = true
pip_ini = true
maven_settings = true
gradle_init = false
cargo_config = true
```

## 备份

文件级写入前会自动备份到 `~/.lml-tool/backups/{ecosystem}/`，保留最近 20 份。可在 **镜像加速** 页按生态查看并恢复。

## 相关入口

- **工具链**：检测 Node / Python registry 与 PyPI 当前有效值；Node 页可选项目目录溯源 `.npmrc`
- **环境变量**：仅管理 HKCU profile，不直接改配置文件；应用 npm/pip profile 后可在镜像页核对是否一致
- **CLI**：`lml-tool mirrors scan` / `apply` / `backups` / `restore`
- 详见 [工具链](./toolchain.md)
