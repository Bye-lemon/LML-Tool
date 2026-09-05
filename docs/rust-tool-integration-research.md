**Rust 工具集成调研 — lml-tool**

调研日期：2026-09-05。依据：当前工作区源码，以及项目官方仓库、文档和发布记录。本文是选型建议；没有安装候选工具、修改功能代码或进行本机性能测试。优先级和成本属于结合当前架构的工程判断。

**结论**

建议第一批做 ripgrep 内容搜索、dufs 局域网分享，分别覆盖开发检索与文件传递。Oxipng 调整为按需候选：它主要优化已有 PNG 的文件体积，尚无实际使用需求或压缩率测试支持其进入首批。

第二批优先考虑 qsv 表格数据处理、Czkawka 重复文件整理、ast-grep 结构化代码检查。它们的增量价值较高，但需要更完整的数据展示、任务管理或变更预览。

筛选顺序为：现有功能缺口 → Windows 可用性 → 可编程接口 → 接入及分发成本 → 维护状态。没有按 GitHub 星数排名。

**1. 当前仓库与新增功能的边界**

| 已有基础 | 当前代码证据 | 对选型的影响 |
| --- | --- | --- |
| Windows 桌面应用，Tauri 2 + React | [项目约定](../AGENTS.md)、[应用配置](../src-tauri/tauri.conf.json) | 优先原生 Windows 库或可直接分发的 Windows CLI |
| 系统、开发、工具、NLP、视觉分组 | [导航配置](../src/lib/nav-groups.ts)、[工具定义](../src/lib/tools-constants.ts) | 新能力尽量进入既有分组，避免一个命令一个页面 |
| tokei 14、tokenizers 0.22 已内嵌 | [Cargo.toml](../src-tauri/Cargo.toml)、[代码统计说明](code-stats.md) | 代码行数统计和基础分词不重复建设 |
| uv 检测、安装与配置管理 | [安装模块](../src-tauri/src/toolchain/install.rs)、[Python 工具链](../src-tauri/src/toolchain/python.rs) | uv 属于现有能力；Ruff 可作为 Python 工具链扩展 |
| 已有文本对比、正则、Unicode、语料处理及大量视觉工作台 | [工具定义](../src/lib/tools-constants.ts) | 数据工具应补充表格操作，视觉工具应补充压缩与输出 |
| reqwest、ignore、rayon 已依赖 | [Cargo.toml](../src-tauri/Cargo.toml) | HTTP 请求与文件扫描已有可复用基础 |
| 有受管理的 Windows 子进程执行器 | [process.rs](../src-tauri/src/process.rs) | CLI 接入有基础，但仍需流式结果、取消和常驻进程管理 |

这里的“已有”指当前工作区中的实现，包括尚未提交的内容，不代表已经发布的安装包能力。

**2. 优先候选：适合形成产品功能**

P0 为首批验证建议，P1 为后续候选；成本比较以一个范围受控的可用版本为准，不包含完整复刻上游产品。

| 优先级 | 项目与主许可证 | 建议在工具箱中提供的能力 | Windows / 接入方式 | 成本及边界 |
| --- | --- | --- | --- | --- |
| P0 | [ripgrep](https://github.com/BurntSushi/ripgrep)，MIT 或 Unlicense | 内容搜索：目录、文件类型、正则、命中上下文、结果导出 | 官方 Windows 二进制；优先 CLI JSON 输出，后续可评估 grep 系列库 | 中；提供大目录搜索、流式结果与取消。它按需扫描文件，不能直接承担全盘索引服务 |
| P0 | [dufs](https://github.com/sigoden/dufs)，MIT 或 Apache-2.0 | 临时文件分享：选择目录、分享地址、访问口令、只读/上传开关、停止分享 | 官方 Windows 二进制；作为工具箱管理的常驻子进程 | 中；需管理端口、绑定网卡、生命周期和防火墙失败提示。二维码由工具箱生成 |
| P1 | [qsv](https://github.com/dathere/qsv)，MIT | 表格数据工作台：CSV/TSV 统计、字段筛选、去重、连接、抽样、格式转换 | 有 Windows MSVC 预编译包；优先 CLI，以 CSV/JSON/JSONL 或结果文件交换数据 | 中至高；先选少数本地命令。Excel/Parquet/SQL 等能力取决于构建变体与 features；不同命令的内存行为不同 |
| P1 | [Czkawka](https://github.com/qarmin/czkawka)，core/CLI 为 MIT | 重复文件、空文件夹、相似图片分组及人工整理 | CLI 支持 Windows 10+；深度集成优先评估 czkawka_core | 中至高；第一版只扫描和导出候选清单。相似图片不能等同于完全相同文件 |
| P1 | [ast-grep](https://github.com/ast-grep/ast-grep)，MIT | 代码结构搜索、规则扫描、批量修改预览 | Windows 安装支持；CLI --json=stream，或适配其 Rust crates | 中；适合代码统计旁的“代码检查”。基于语法结构，不能替代类型推断和完整静态分析 |
| P1 | [resvg](https://github.com/linebender/resvg)，MIT 或 Apache-2.0 | SVG 转 PNG、尺寸与背景设置、统一的图形导出 | Rust 库 / CLI；纯 Rust 渲染实现，官方说明支持 Windows | 低至中；用于静态 SVG，不能替代完整 HTML/CSS 页面渲染。中文需指定字体来源 |
| P1 | [dust](https://github.com/bootandy/dust)，Apache-2.0 | 磁盘占用：目录树、空间排行、矩形树图 | Windows 支持，CLI -j 输出 JSON | 中；图表由工具箱实现。MSVC 包有运行库要求；需定义硬链接、目录联接和逻辑大小的统计口径 |
| P1 | [Hurl](https://github.com/Orange-OpenSource/hurl)，Apache-2.0 | API 回归测试：请求集合、断言、变量提取、测试报告 | 官方 Windows 包；支持 --json、--report-json 和 JUnit 报告 | 中；适合可保存、可重跑的接口检查。Windows 需 Visual C++ 运行库；源码构建涉及原生库 |
| P1 | [oha](https://github.com/hatoo/oha)，MIT | HTTP 性能测试：吞吐、延迟分位数、错误与状态码分布 | Windows 支持；--output-format json，官方提供 JSON Schema | 中；与 Hurl 共用网络测试入口。默认限制并发、请求量和时长；JSON 汇总不等于逐秒进度 |

许可证列仅记录所链接项目或指定组件的主许可证；选定构建产物后，还需随包保留对应依赖的 notices。库接入能减少子进程适配，但增加主程序编译与升级耦合；不应只因项目用 Rust 编写就全部嵌入。

**3. 适合扩展已有页面的轻量候选**

| 项目 | 最合适的落点 | 接入依据 | 取舍 |
| --- | --- | --- | --- |
| [fd](https://github.com/sharkdp/fd) | 与 ripgrep 合并为文件与内容搜索 | Windows 支持；MIT/Apache-2.0；使用 -0 输出 NUL 分隔路径 | 文件名、大小、时间筛选有用；仓库已有 ignore walker，也可比较自行组合的成本，无需独立大页面 |
| [typos](https://github.com/crate-ci/typos) | 代码检查页的拼写扫描 | MIT/Apache-2.0；--format json 返回 JSONL | 适合英文标识符和文档；不能当作中文校对工具，项目术语需要忽略词典 |
| [Ruff](https://github.com/astral-sh/ruff) | Python 工具链的检查/格式化入口 | MIT；[官方安装说明](https://docs.astral.sh/ruff/installation/)覆盖 Windows；[配置文档](https://docs.astral.sh/ruff/configuration/)说明 JSON 输出 | 结合现有 uv 管理顺畅；格式化和自动修复应先展示 diff |
| [Hyperfine](https://github.com/sharkdp/hyperfine) | 开发工具的命令耗时对比 | MIT/Apache-2.0；Windows 支持；JSON 导出 | 提供预热、重复运行和统计对比。初期只支持明确的命令模板，避免引入无边界脚本平台 |

**4. 条件成熟后再做的候选**

| 项目 | 值得做的条件 | 暂缓原因 |
| --- | --- | --- |
| [Oxipng](https://github.com/oxipng/oxipng)，MIT | 明确需要减小 PNG 体积，并经真实样本验证节省比例值得额外处理时间 | 支持 Windows 和 Rust 库调用，但不增加图像处理能力。源码已有基于 Canvas 的 PNG 编码；接入相当于在导出后增加优化步骤，对 JPEG/PDF 输出没有直接收益 |
| [Typst](https://github.com/typst/typst)，Apache-2.0 | 有固定的代码统计、数据质检或网络测试 PDF 报告模板需求 | Windows CLI 可用，但模板、字体与资源管理有额外成本；不能自动把现有 HTML 页面等价转换成排版文档 |
| [Tantivy](https://github.com/quickwit-oss/tantivy)，MIT | 有长期语料库、本地知识库检索需求 | 支持 Windows 的全文检索库；要自行实现抽取、索引更新与回收、中文分词和查询 UI。它并不直接提供完整知识库或 RAG 应用 |
| [Trippy](https://github.com/fujiapple852/trippy) | 经常排查跨网段、云主机访问路径问题 | 可做逐跳延迟、丢包分析；[官方权限文档](https://trippy.rs/guides/privileges/)要求 Windows 管理员权限，提权应限制在诊断进程 |
| [xh](https://github.com/ducaale/xh)，MIT | 需要 HTTPie 风格命令或请求导出功能 | 有 Windows 预编译包，但当前已有 reqwest。其 --json 表示请求体序列化，不能误当作统一响应报告协议；普通 HTTP GUI 可直接复用已有后端 |

**5. 核心候选的维护快照**

以下是调研时打开官方 releases/latest 后实际跳转到的版本，仅作时间点快照，不代表已经验证这些版本能在本仓库编译或打包。

| 项目 | 本次查到的稳定版本 | 官方记录对判断的帮助 |
| --- | --- | --- |
| ripgrep | [15.2.0](https://github.com/BurntSushi/ripgrep/releases/tag/15.2.0) | 发布说明包含忽略规则修复与目录遍历改进 |
| Oxipng | [10.2.1](https://github.com/oxipng/oxipng/releases/tag/v10.2.1) | 已有近期补丁版本；库接入是官方支持方式 |
| dufs | [0.46.0](https://github.com/sigoden/dufs/releases/tag/v0.46.0) | 包含 JSON 元数据、日志及共享路径相关修复 |
| qsv | [22.0.1](https://github.com/dathere/qsv/releases/tag/22.0.1) | 更新频繁，发布说明还记录了 tag 之后的打包调整；采用固定资产与校验和比只记录版本号更可靠 |
| Czkawka | [12.0.1](https://github.com/qarmin/czkawka/releases/tag/12.0.1) | 核心仍有更新；官方明确 GTK 界面在 12.0 后停止发布新二进制 |
| ast-grep | [0.45.3](https://github.com/ast-grep/ast-grep/releases/tag/0.45.3) | CLI 与结构化结果文档可直接用于适配原型 |

搜索引擎缓存可能落后于发布页面，例如曾返回 Oxipng 10.1.1 和 qsv 21.1.0。因此上表使用实际打开的发布页；最终接入仍应核对所选 Windows 资产、编译目标和对应版本文档。

**6. 三个需要明确的集成细节**

1. **Oxipng 的“无损”需要对应具体选项。** 官方说明 --alpha 会改变完全透明像素的颜色值，--strip 会移除元数据。当前工具箱有图像分析功能，因此默认关闭 alpha 改写并保留元数据；需要瘦身元数据时再给用户选项。依据：[官方用法](https://github.com/oxipng/oxipng#usage)。

   经用户追问后补查：[image-io.ts](../src/lib/visual/image-io.ts) 中 imageDataToPngBytes 使用 canvas.toBlob("image/png")；[图像差分](../src/pages/ImageDiffPage.tsx)和[图像调试台](../src/pages/CvBenchPage.tsx)有 PNG 导出调用。[扫描件效果](../src/pages/LookScannedPage.tsx)当前图片导出为 JPEG，另有 PDF 导出。这是源码层面的核对，没有验证用户运行版本的界面入口。即使有 PNG 导出，也不足以证明需要额外压缩；此前将 Oxipng 列为 P0 的需求依据不足。

2. **Czkawka 应按组件接入。** [官方 FAQ](https://github.com/qarmin/czkawka/blob/master/instructions/FAQ.md)区分了 core/CLI 的 MIT、Krokiet/Cedinia 源码与包含 Slint 的完整应用许可证。建议验证核心库或 CLI 的重复文件和常见格式图片能力；视频去重需要 FFmpeg，部分 HEIF/RAW 能力在 Windows 上有额外构建限制。依据：[CLI 说明](https://github.com/qarmin/czkawka/blob/master/czkawka_cli/README.md)。

3. **CLI 输出协议必须逐工具适配。** [ast-grep](https://ast-grep.github.io/guide/tools/json)提供 JSONL 流；[typos](https://github.com/crate-ci/typos#custom)用不同退出码区分拼写发现与执行错误；[Hurl](https://github.com/Orange-OpenSource/hurl#json-output)支持运行报告；[oha](https://github.com/hatoo/oha)提供 JSON 汇总和 Schema。不能统一按“退出码非零就是执行失败”，也不能把终端彩色文本当稳定协议。

**7. 对当前架构的接入建议**

轻量且有清晰库 API 的能力优先内嵌，例如 Oxipng、resvg；Czkawka core 先做小范围编译验证，再决定内嵌或独立 helper。现成 CLI 与重型依赖优先由工具箱管理版本和进程，例如 ripgrep、qsv、Hurl、oha；dufs 单独按常驻服务管理。Typst 等低频重型组件可在启用功能时安装。

当前 [process.rs](../src-tauri/src/process.rs) 已有无窗口启动、超时和 Windows Job Object 进程树管理，但 stdout/stderr 各只保留前 4 MiB，最后一次性返回，stdin 关闭。这适合短命令，不能直接承接大规模 JSON 搜索结果或常驻文件服务。

建议新增一个范围有限的任务层：

- 前端提交明确的工具请求；后端适配器将其转成参数数组，执行已登记且版本固定的程序。
- 每个任务返回 jobId；进度和结果分批传递，支持取消。大结果保存到临时结果文件，前端分页读取，截断必须显式标记。
- 按工具区分成功、发现问题、部分成功、取消、超时及启动失败，统一转换成应用自己的结果结构。
- 常驻服务记录 PID、监听地址、端口和启动状态；停止分享及应用退出时回收所管理的进程树。
- 配置可放入现有配置目录；若随安装包分发二进制，需补充 externalBin/资源声明。当前 externalBin 为空。

上述是建议的新能力，不是已经存在的通用框架。第一批可只满足 ripgrep 和 dufs 的实际需求。

删除重复文件、覆盖原文件、批量代码改写遵循仓库约定：先生成影响清单或 diff，再确认执行。扫描、预览与另存新文件可独立实现。

**8. 首批实施范围与验证目标**

| 批次 | 范围 | 应验证的结果 |
| --- | --- | --- |
| A：两个最小可用功能 | ripgrep 内容搜索；dufs 只读目录分享 | 在 Windows 中文/空格/长路径上工作；搜索可取消且截断可见；分享可从第二台设备访问并能彻底停止 |
| B：两个工作台 | qsv 的统计/筛选/去重/抽样；Czkawka 重复文件与相似图片扫描 | 大文件处理内存可控；异常行和不完整扫描可见；相似分组可以人工比较；先输出清单，不默认删除 |
| C：开发和网络增强 | ast-grep/typos/Ruff 的问题列表；Hurl/oha 的测试报告 | 发现问题与工具失败分开；改写有 diff；接口结果和压测统计可导出；取消不遗留子进程 |

性能验收应先用真实项目、真实 PNG 和真实 CSV 建立基线，再给出耗时与内存目标。此次调研没有足够依据承诺特定加速倍数或安装包增量。
