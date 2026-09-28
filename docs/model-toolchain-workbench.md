# 模型与项目工具链首版

开发分组提供项目依赖与接口压测；模型仓库和容器镜像统一为一级入口“资产中心”（`/assets`）。旧模型和 Podman 路由重定向到对应资产页签。沿用 Windows Tauri + Rust 主线，不增加 Python 服务或 Docker Desktop 依赖。

## 接口压测

- 独立 OpenAI 兼容 Chat Completions 配置，支持流式请求、最多 8 档固定并发（1–64）、每档最多 1000 个请求、预热、超时、停止、历史报告及 JSON/CSV/Markdown 导出。
- 每档创建有限请求队列，始终维持不超过指定数量的在途请求，完成一个再补发一个；不自动重试。预热独立于测量窗口。
- 分别记录首正文、首推理、最后正文、完整请求耗时及内容数据块间隔。数据块间隔不称作逐 Token 延迟；返回角色或空数据块不算首内容。
- Token 仅取服务返回的 `usage.completion_tokens`。若成功样本中任一缺失 Token，则整档不显示 Token 吞吐，保留字符吞吐。没有隐式 tokenizer 估算。
- 聚合吞吐使用本档成功输出总量除以本档墙钟时间；墙钟时间包括失败请求占用时间。延迟分位数只使用成功样本，并列有效样本数。
- API Key 只在本次会话内存中使用，不写入报告；当前尚不提供命名连接或持久凭据管理。配置与用户测试文本存于 `%USERPROFILE%\.lml-tool\llm-benchmarks\`，响应正文不保留，错误不写入服务返回原文。
- 历史界面读取最近 20 份报告，合计读取上限 64 MiB；不会删除更早报告。每请求最多记录 4096 个内容块间隔，整轮最多 262144 个，超限明确报错；响应需为 `text/event-stream`。
- SSE 中途断开、服务错误、HTTP 错误、超时和取消分别记录，不把提前结束视为成功。应用重启后未结束运行标为中断，不自动继续发起请求。
- 配置明确告知开始会向目标发送用户文本，预热也是真实请求。开发验证只使用本机 HTTP fixture，不自动调用付费或真实模型端点。
- 结果页提供完整请求延迟分位数、首正文延迟、Token/字符/成功请求吞吐、结果堆叠、成功耗时分布及逐请求趋势共八类图表，均显示标题、口径、轴单位和图例。缺失值不补零，逐请求趋势仅显示最近 200 条并明确按返回顺序。
- 报告导出使用原生保存对话框，先授权所选路径再写入；界面报告保存位置、取消或错误，不将点击按钮视为落盘成功。

## 通用导出反馈

共享 `browser-download` 入口在桌面端统一使用原生保存对话框，顺序处理多文件导出，并在写入完成后显示路径。取消、失败与写入中有独立提示。沿用现有写入接口的单文件 64 MiB 限制，在转换 Base64 前检查大小。浏览器预览只提示已提交浏览器下载，不宣称文件已落盘。

## Python 项目依赖

- 指定项目目录和 `python.exe`，读取实际解释器/虚拟环境、安装包及 `pip check`。
- pip 安装、requirements 安装和独立项目 `uv sync --locked` 均先执行 dry run，再独立确认。实际修改仅允许已有虚拟环境，不创建或删除环境。
- 预览绑定目标及本地输入指纹，执行前重新核验。同步拒绝 uv workspace，避免改变环境范围。requirements 首版只支持普通包规格，不支持 URL、嵌套文件、editable 或选项。
- Windows Job 管理进程树，停止不承诺回滚；退出后复查 `pip check`。日志脱敏、限额并显示截断状态。
- 历史存于 `%USERPROFILE%\.lml-tool\project-dependency-history.json`。未锁定 pip 规格仍可能随远端索引变化，预览不是制品锁文件。

## 模型仓库

- 下载支持模型文件与 Tokenizer 两种模式；模型用途可选择通用文件或经过推理校验的 Embedding 缓存。Tokenizer 转换、Embedding 仓库注册与本地包导入集中在资产中心，实验页仅选择已有缓存。
- 仓库列表支持全选、取消全选与逐文件下载进度。Ollama Library 显示 config 和每个 blob 的进度及校验状态，不在表单顶部插入下载面板。
- 模型列表替代下载记录页签，按存储来源、仓库、版本聚合，同时显示 Tokenizer 与 Embedding 实验缓存。支持多选 LLM、Embedding、Tokenizer、Reranker、视觉、语音、多模态标签与筛选；标签保存于 NLP 缓存根目录下 `model-resources/metadata/model-tags.json`，不改变推理兼容性。

- 支持 Hugging Face、HF-Mirror 与 ModelScope 公开仓库。HF 与镜像源默认 `main`，ModelScope 默认 `master`；显示文件大小并选择下载文件，支持取消、保留部分文件和续传。
- 续传验证 Content-Range、最终验证大小；远端有可信 LFS SHA-256 时校验 SHA-256，否则明确只验证大小。文件下载完成不代表应用能推理该模型。
- Hugging Face 官方源新增“自动 / 标准 HTTP”下载方式。自动模式仅对至少 8 MiB、有可信 SHA-256、没有 HTTP 部分文件且应用使用系统代理策略的文件尝试官方 Rust `hf-xet 1.6.0`；Xet 元数据不可用或传输失败时显示原因并回退 HTTP。已有 HTTP 进度继续续传，自定义代理、直连和其他下载源沿用现有 HTTP 客户端。
- Xet 有序数据流由应用写入独占暂存文件，成功后才交给现有 SHA-256 校验与快照发布。取消会关闭应用 writer 并清理本次暂存，HTTP 部分文件不受影响。显式限制单文件缓冲 64 MB、总缓冲上限 256 MB、下载并发 4–8，关闭 chunk cache；未启用自动高性能模式。加速效果依网络、磁盘和远端条件，尚未测量真实模型吞吐。
- 使用官方当前的 Xet Rust 接口，不依赖 Python。`hf_transfer` 已被官方弃用，依据 [Hugging Face 下载指南](https://huggingface.co/docs/huggingface_hub/guides/download)；Xet 使用 Windows native TLS，关闭默认 TLS feature，避免引入额外的 aws-lc 构建依赖。
- 缓存复用应用 NLP 缓存根目录，但通用资源不混入经过运行时验证的 Embedding 资源记录。
- Ollama Library 直接通过官方 registry 下载公开模型，无需本机服务。预览 manifest 摘要及大小；下载前重新读取 tag，核对 manifest 内容摘要与预览一致，再按不可变摘要下载 config 与各层并逐文件校验 SHA-256。完成后发布标准 `models/blobs` 与 `models/manifests/registry.ollama.ai` 目录。下载结果保存独立目录，不自动替换本机服务的模型。
- Ollama 本机模型页签保留已安装模型、详情、删除影响预览及确认；地址与模型可传递到压测页面。已移除通过 Ollama 服务拉取的界面及接口。
- 暂不支持私有模型仓库、用户选择缓存根目录、并发下载或本机 Ollama 服务安装。下载与导出显示开始、进度、校验、完成路径、取消及失败状态。

## 容器镜像

默认直接从公开 Registry 下载，无需安装 Podman 或 Docker 服务；支持匿名 Bearer 鉴权、指定 Linux 平台、嵌套 OCI index、manifest/config/layer 摘要校验，并导出单平台 OCI archive。目标卷硬链接能力在下载前检查，失败或取消清理本次私有暂存归档，重试从头下载。仅支持匿名公开镜像，不读取本机登录凭据。

已移除 Podman 原生检测、拉取和导出界面及 IPC。直接 Registry 下载按摘要显示每层字节进度、等待、完成、取消和失败状态，详见 [容器镜像管理](podman-images.md)。

## 后续阶段及验收边界

无服务 Registry 下载已实现公开匿名获取和单平台 OCI 归档；私有仓库凭据、断点续传、多平台合包和真实运行时导入尚不在本轮自动验证范围。

真实端点多档压测、实际项目安装与同步、真实大模型下载、OCI 归档在外部工具中导入，应在用户指定可用环境后进行验收。自动化测试验证协议、取消、统计、预览与确认等行为，不能替代这些外部环境验收。

## 本轮验证记录（2026-09-23）

### 下载源、无服务下载与图表增强

- Rust 全量 `cargo test --lib --no-fail-fast --offline`：444 通过、8 忽略、0 失败，含异步 future 小于 64 KiB 的栈溢出回归约束，以及 Xet 资源配置、取消、暂存和代理回退规则。
- 本轮最后一次前端全量：1237 通过、3 跳过、0 失败（383 个测试套件）。覆盖共享保存的原生落盘反馈、取消和队列，模型源和下载方式选择、回退原因保留，以及容器镜像下载状态。TypeScript、全仓 ESLint、Prettier、IPC 契约及 Vite 生产构建通过。
- 内置浏览器使用独立视觉测试入口检查八张真实图表的渲染、深浅主题、可见标题/坐标单位/图例，以及窄窗口无页面横向溢出。测试数据仅在 `tests/fixtures/benchmark-preview.*` 中，不进入生产页面。另检查三个模型源、默认版本、Ollama Library 入口及容器镜像默认直接下载页签。
- Registry loopback 测试完整覆盖匿名 Bearer、平台索引、嵌套索引、OCI tar 内容、Docker Schema 2 转换、跨源 CDN 不携带 token、摘要损坏、取消、目标已存在及发布竞态。
- ModelScope 官方提交列表接口已用公开仓库在线验证：`/api/v1/models/{repository}/commits?Ref=master&PageNumber=1&PageSize=1` 的 `Data.Commit[0].Id` 用于固定仓库提交；文件列表内单个文件的 `Revision` 不作为仓库 HEAD。
- 实际下载 ModelScope `Qwen/Qwen3-0.6B` 固定提交的 `config.json`，HTTP 200、726 字节，SHA-256 与清单一致。Ollama `gemma3:270m` manifest 在线读取成功；其 registry 按 manifest 内容摘要请求返回 `MANIFEST_UNKNOWN`，所以实现采用重新读取 tag 后验证预览摘要。HF-Mirror 在线请求被远端关闭连接，尚未完成该源的在线验收。
- Xet 真实小文件测试 `official_xet_tiny_weight_smoke` 已单独执行，在 Hugging Face 元数据连接阶段遇到 `tls handshake eof`，未进入文件传输，不能视为 Xet 在线验收通过。测试默认忽略，显式运行时限制文件小于 2 MiB 并校验可信 SHA-256；用户说明网络可能存在黑名单，因此不继续网络排查或增加绕行方案。
- 集成 Xet 后复测：下载 future 为 2,512 字节，IPC future 为 2,864 字节，Xet 适配器 future 本身为 2,560 字节，均低于 64 KiB 回归约束；最后一项同时约束装箱前的构造阶段。

### 本轮 release 产物（2026-09-24）

- `cargo build --release --bin lml-tool-desktop --features tauri/custom-protocol --offline` 成功，正式版内嵌本轮前端构建。
- `npm run tauri -- bundle --bundles nsis --ci` 成功，安装包为 `src-tauri/target/release/bundle/nsis/英平的工具箱_3.0.3_x64-setup.exe`；可执行文件为 `src-tauri/target/release/lml-tool-desktop.exe`。
- 首次打包在下载 NSIS 工具时受沙箱网络限制，授权后重试完成；重试时未设置 bundle type 占位符已被首次写入替换，二进制核查为 0 个 `UNK`、2 个 `NSS` 标记。
- 产物大小、时间与 SHA-256 记录在 `output/model-toolchain/release-artifacts.json`。本轮未自动安装，也未完成新的原生窗口启动及完整下载操作验收；内置浏览器验收与协议/回归测试不代替原生交互验收。

### 原生启动栈溢出修复

初次交付遗漏了 release 原生启动验收。Windows 错误 `0xc00000fd` 出现在 release 启动和 debug 读取模型下载记录时：下载异步函数跨 `await` 保存了 1 MiB 固定数组，使下载 future 达到 1,049,152 字节，超过 GUI 主线程的 1,048,576 字节栈保留量。即使调用的是同一命令的记录分支，也会受到该命令 future 大小影响。

复制和摘要校验缓冲区现改为直接使用堆分配的 `Vec<u8>`，没有增大线程栈。修复后下载 future 为 1,728 字节，IPC future 为 1,992 字节。`ipc_futures_do_not_embed_large_download_buffers` 回归测试约束两者小于 64 KiB，且不在测量时构造巨大 future；模型资源模块 10 项测试通过。

### 首轮功能验证

- `cargo test --lib --no-fail-fast`：426 通过，7 项按原配置忽略。
- `npm test -- --maxWorkers=2`：1211 通过，3 跳过；降低并行度后完整通过，默认并行度首轮曾出现 UI 测试超时。导航入口旧断言已随本次功能更新。
- TypeScript、ESLint、Prettier、IPC 契约检查及 Vite 生产构建通过。
- 使用 Codex 内置浏览器检查真实页面导航、压测/模型资源 Tab、requirements 入口、Podman 平台选择，并读取 720 像素视口 DOM 几何确认页面无横向溢出。浏览器没有 Tauri 后端，界面明确显示仅支持查看，不将浏览器 UI 检查视为原生安装/下载功能验收。
