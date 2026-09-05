# NLP 工具箱：参考实现与工程设计

当前实现聚焦四个工作台：分词实验室、文本对比实验室、模式匹配实验室、Unicode 检查。各台统一为单样本与数据集模式，导入、字段选择、采样和输入校验是公共能力，不再独立设立语料体检页面。改进重点是可复核的算法、明确的统计总体、实际模型推理、可导出的实验参数及可控的资源流转。Chat Template、文本切块与文本清洗不再作为独立功能入口；旧实验代码的存在不代表当前产品承诺。

## 一手资料与落地

| 参考项目 / 文档                                                                                                                                                                                                    | 借鉴点                                                                | 本项目实现                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Hugging Face Tokenizer Playground](https://github.com/huggingface/transformers.js-examples/tree/main/the-tokenizer-playground) / [Tokenizers Quicktour](https://huggingface.co/docs/tokenizers/main/en/quicktour) | 分词结果和原文 offsets、多种结果表示、编码参数                        | 单样本内的单/多模型对比与独立数据集模式；中文、代码、数字、多语言示例；原文、片段与 IDs                |
| [Tokenizers Encoding](https://huggingface.co/docs/tokenizers/api/encoding) / [Models](https://huggingface.co/docs/tokenizers/api/models) / [Tokenizer API](https://huggingface.co/docs/tokenizers/api/tokenizer)   | 真实 ID、特殊标记、模型 UNK 配置、批量编码                            | 固定样本集合及模型 commit；实际 UNK ID 比例；每模型加载一次、后台批量编码；无可观测定义的指标标记不可测 |
| [RapidFuzz distance](https://rapidfuzz.github.io/RapidFuzz/Usage/distance/index.html)                                                                                                                              | 明确区分 Levenshtein、完整 Damerau–Levenshtein、OSA、LCS、Jaro 的语义 | 本地序列算法、明确归一化公式、Unicode 分段参数；边界和参考向量测试；不将 OSA 冒称完整 Damerau           |
| [jsdiff](https://github.com/kpdecker/jsdiff)                                                                                                                                                                       | Unified Patch、行尾和末尾换行的精确处理                               | 使用 diff 包生成可回放 Patch；分栏/内联、空白标记、变更导航，导出不受查看过滤条件影响                   |
| [E5 模型卡](https://huggingface.co/intfloat/multilingual-e5-small) / [MiniLM 模型卡](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2)                                                                | 模型特定的前缀、mean pooling、归一化、序列预算                        | 两个固定版本的 q8 模型在本机推理；E5 对称/检索前缀；显式截断；384 维向量、相似度矩阵和完整报告          |
| [regexpp](https://github.com/eslint-community/regexpp) / [RegExr](https://github.com/gskinner/regexr)                                                                                                              | ECMAScript 正则 AST、捕获组、规则和替换工作区                         | 真实语法树及源码区间、提取/替换预览、Worker 超时；同时提供精确多模式算法供对照                          |
| [aho-corasick MatchKind](https://docs.rs/aho-corasick/latest/aho_corasick/enum.MatchKind.html)                                                                                                                     | 多模式匹配时重叠结果与最左优先/最长策略的不同                         | KMP、Aho–Corasick、Path Glob；明确候选与保留结果、编译/搜索时间、覆盖范围并集                           |
| [CyberChef](https://github.com/gchq/CyberChef#features)                                                                                                                                                            | 可复用配方、组合步骤、逐步检查                                        | 此前用于清洗实验；独立入口已下线，现保留基础函数供后续复用                                              |
| [Unicode Code Converter](https://r12a.github.io/app-conversion/)                                                                                                                                                   | 同一文本的码点、转义、UTF-8/UTF-16 表示                               | 码点/特征搜索、编码结果导出、四种规范化对照和原文定位                                                   |
| [OpenRefine Facets](https://openrefine.org/docs/manual/facets) / [DataTrove](https://github.com/huggingface/datatrove#summary-statistics)                                                                          | 按特征缩小检查范围、长度分布、语料概览                                | CSV/JSONL/Parquet 字段选择、异常筛选及原始记录回看；长度分位数、三种重复规则、筛选样本 JSONL            |

这些来源分别用于确认算法定义、模型使用约定和交互方式。没有把不同模型的指标混成一个综合「质量分」，也没有把参考项目拥有的功能自动列为本项目能力。

## 可复核的实验口径

### Tokenizer 评估

语料评估固定文件、字段、采样方式、种子和实际入选记录，所有已缓存模型处理相同样本。已解析范围与文件总体分开呈现，不把文件前 5,000 行的抽样说成全量统计。空白、非文本、解析失败和编码失败分开计数，失败不以零 Token 冒充成功。均值与 nearest-rank P50/P95/P99 只基于成功非空记录；Token 总数包含明确启用的特殊 Token，UNK 比例分母排除特殊 Token。

UNK 读取实际模型配置。不存在可观测 UNK ID 的 BPE 显示不可测，不能解读为词汇全部收录。当前不从 `##`、`▁` 或 `<0x..>` 外观猜测通用碎片率或字节回退率。异常原文、高膨胀样本和逐行指标与模型 commit、缓存 SHA、特殊 Token 参数一并导出，便于重放同一实验。

批次在 Rust 后台运行，每模型只加载一次；页面生命周期不拥有该任务。取消在批次边界检查，保留已经完成的部分报告。单个模型/样本失败可隔离，避免一次坏数据使整个对比消失。

### 文本距离、分布与表征

三类问题使用不同结果区：精确差异解释改了哪里；编辑距离/n-gram 分布解释符号层面的差异；embedding 显示指定模型产生的向量关系。频数余弦不是语义相似度，余弦分数不是概率，逐行最近邻不是一对一语义对齐。

预处理顺序、码点/字素/词单位、分词 locale、n-gram 长度和实际单位数组均可导出。Jensen–Shannon 使用 base-2、不加平滑；散度与其平方根距离分开显示。空分布不制造零距离或满分相似度。所有涉及矩阵或可能阻塞的算法有输入/计算容量和 Worker 时间限制，拒绝超预算而非静默缩短样本。

本地 embedding 采用以下固定 ONNX 转换版本，而非跟随 main 更新：

- [Xenova/multilingual-e5-small @ 761b726dd34fb83930e26aab4e9ac3899aa1fa78](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78)。E5 按任务给两侧添加 `query: ` / `passage: `，本项目对称比较两侧均用 `query: `。
- [Xenova/all-MiniLM-L6-v2 @ 751bff37182d3f1213fa05d7196b954e230abad9](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9)。作为英语对照，不套用 E5 的前缀。

运行时为 Transformers.js + ONNX Runtime WASM CPU，采用 q8、attention-mask mean pooling、L2 归一化。超长默认报错，开启截断才从右侧截断；记录实际 input IDs、编码文本、Token 数及有效上限。逐行每侧最多 32 条，导出原文、向量、矩阵、前缀、revision 和运行参数。不同模型分数及用户阈值需要在实际语料上解释，不宣称跨模型校准。

模型文件通过 Hugging Face 或 hf-mirror 下载。桌面端只允许指定仓库、固定 commit 和文件清单，复用系统代理、缓存目录及迁移流程；校验和验证本地文件完整性，不是第三方签名认证。取消时同时终止 Worker 和挂起的 Rust 网络读取；离开页面保持任务，退出应用不恢复未完成请求。

### 模式与语料

正则 AST 使用实际 ECMAScript 解析器，范围与匹配结果都使用 UTF-16 索引。KMP/Aho–Corasick 的 ASCII 忽略大小写规则与 JavaScript 正则 flags 分别呈现；Path Glob 是明确子集，不冒充所有 shell 方言。候选匹配、重叠消解后的结果和并集覆盖率各自计量，报告保存模式来源与参数。

集合重复与重叠归入文本对比的数据集模式，按 ID 的成对回归与不依赖 ID 的内容重叠分别分析。比较键不改写原记录，也不等价于语义去重；扫描预算和验证范围需要与结果同时显示。Unicode 数据集诊断负责字符特征、规范化变化和碰撞，空白或组合标记不会自动认定为错误。Parquet 使用实际列式解析及压缩 fixture，复用字段选择流程。

## 统一资源模态框与页面设计

**Ctrl+Shift+Space** 唤起统一资源模态框。页面只注册其当前输入和分析结果，不显示常驻发送区；打开后才读取资源内容。模态框汇总当前页资源和用户先前选中的可见文本，提供预览、复制、完整导出、目标工具与目标输入位置选择。

各工具的输入草稿相互独立。发送仅修改目标输入，文本对比可选 A/B；最近 8 次流转可恢复到原目标，在本次会话内保留。预览截断不影响完整导出；旧页面资源卸载后不可误选，隐藏 DOM、密码输入和超范围选区不会被当作当前可见资源。

页面继续使用 PageShell、ToolPageHead、Geist 灰阶与既有交互 token。导航收敛到四个工程工作台，统一使用「单样本 / 数据集」模式；输入、参数、结果分区，高级定义和原始参数按需展开。长表格采用局部滚动，错误统一为 Callout，任务进度、取消和旧报告快照状态直接可见。

## 依赖与验证

实现使用 `diff`、`@eslint-community/regexpp`、`@huggingface/transformers` 与本地 ONNX Runtime 资产；其余文本算法和语料解析复用已有代码。npm 官方源连接失败时使用阿里镜像 `https://registry.npmmirror.com`，不修改用户全局 npm 配置。

```powershell
npm run typecheck
npm test
npm run build
node tests/smoke/nlp-workers.mjs
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::nlp
```

验证按不同层级进行：

1. 算法参考向量和边界：Unicode 分段、完整 Damerau 与 OSA 区别、分布空集与对称性、正则 AST 与匹配范围、多模式重叠、精确 Patch 回放。
2. 真实本地 fixture：不同 Tokenizer 算法、特殊 Token 与 UNK 分母、语料逐行失败隔离、CSV/JSONL/压缩 Parquet。
3. 生命周期及存储：固定语料快照、切页保留/取消任务、旧结果隔离、缓存 SHA 校验、embedding 完整迁移/冲突保留、Windows 目录联接和悬空 reparse point 拒绝。
4. 浏览器与真实模型：构建后的 Worker、模态框焦点和选区、跨工具 A/B 定向流转、窄窗口，以及指定下载源的真实模型加载和离线复用。Mock 推理或文件 fixture 不替代真实模型验收。

### 本轮真实模型验收（2026-09-05）

`tests/smoke/nlp-embedding.mjs` 下载固定版本模型，使用生产 Embedding Worker 和同源 ONNX WASM，通过本地测试缓存响应文件 RPC。CSP 禁止外网回退。可在完成 `npm run build` 后运行：

```powershell
node tests/smoke/nlp-embedding.mjs --download --model minilm --port 5388
node tests/smoke/nlp-embedding.mjs --download --model e5 --port 5389
```

打开脚本给出的本地地址，执行页面中的 Run 检查；完整结果、模型版本与文件 SHA-256 保存到 `node_modules/.cache/nlp-embedding-smoke/<commit>/last-report.json`。

两模型均实际通过：384 维与单位范数、同文 cosine 为 1、默认拒绝超长输入、显式截断保留模型边界 Token、全新 Worker 离线重载向量最大差值为 0。MiniLM 实际预算 256，边界 IDs 为 101/102；E5 实际预算 512，边界 IDs 为 0/2。E5 额外验证了中文与英文同义排序，以及 query/query 和 query/passage 对应的真实输入 IDs。

真实测试发现并修复了两个问题：Transformers.js v3 截断发生在后处理之后，需要保留固定模型模板的句末特殊 Token；q8 动态量化受批次和 padding 影响，采用逐条编码并记录 `batchSize: 1`，保证同一输入可重复。固定测试句的近义/无关 cosine，MiniLM 约为 0.793/-0.043，E5 约为 0.947/0.667；这是样例验证，不是模型质量排名，也说明不同模型的阈值需要分别校准。

此 smoke 验证真实模型和生产推理链，文件 RPC 由测试缓存提供；Rust 下载、取消、摘要校验及迁移通过独立测试验证，不将两层结果宣称为桌面应用完整端到端下载测试。
