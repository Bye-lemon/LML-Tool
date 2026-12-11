# 显存估算

入口：资产中心 → 显存估算（`/assets/memory`）。

只读取仓库清单、`config.json`、Safetensors 头部、GGUF 元数据或 ONNX 图结构，不下载权重。输出权重、KV 缓存与运行时开销的分解，给出推荐显存，并在填写 GPU 显存时判断是否放得下。

## 能力边界

| 支持 | 暂不支持 |
| --- | --- |
| Transformers Safetensors 文本模型（含分片） | PyTorch pickle 权重 |
| GGUF 文本模型（含分片与多种量化） | ONNX Runtime 运行时开销 |
| ONNX 权重与 KV 缓存输入 | NVFP4 与 packed MLA 共享行缓存 |
| 本地目录离线估算（Safetensors、GGUF、ONNX） | 本地 GGUF 的逐层状态缓存 |
| 生成式模型的 KV 缓存、滑动窗口层、MLA 缓存 | 重复层循环（`loop_config`） |
| 线性/状态空间缓存（KDA、Mamba、conv_L） | 逐层尺寸覆盖（`per_layer_config`） |
| 压缩注意力与稀疏索引器缓存 | |
| vLLM / SGLang 引擎默认值与张量并行 | |
| 视觉/音频编码器运行时开销（按配置自动识别） | |

仓库中没有任何可识别权重时直接报错，不回退到按文件大小猜测。仓库含多个 GGUF 量化文件或多个 ONNX 文件组时，先在“权重文件”中读取并选择一组；未选择时优先 Safetensors，其次唯一一组 GGUF 或 ONNX。

## 使用流程

1. 选来源：远程仓库填 `组织/仓库`，本地目录选路径。
2. 配部署：选 vLLM 或 SGLang，拖张量并行与显存；显存只影响是否放得下与推荐值，不影响权重与 KV。
3. 调负载：上下文、批大小、训批、投机解码都可拖；首次估算成功后，任何改动 120 ms 内自动刷新。
4. 看结论：顶部单卡合计与占用条，下面构成环形图与可展开的二级明细、「合计随上下文变化」的堆叠面积图；点任一行在右栏看逐项计算过程。
5. 复用：复制结论得到四行纯文本；参数会记忆，重开恢复上次设置，点「重置」回到默认。

## 输入

| 字段 | 说明 |
| --- | --- |
| 来源 | 远程 Hugging Face / HF-Mirror，或本地目录 |
| 模型仓库 | 远程模式下的 `组织/仓库`，分支、标签或 40 位提交 SHA |
| 本地目录 | 本地模式下的绝对路径；只读扫描，不发网络请求 |
| 权重文件 | 可选；读取仓库后按文件或分片组选择，默认“自动” |
| 上下文长度 | 滑块 512–声明上限（对数刻度）+ 数字精调，支持 `32K` 简写；留空使用 `config.json`、GGUF 元数据或 ONNX 声明值；低于 512 按下限处理 |
| 批大小 | 滑块 1–256（对数刻度），默认 1 |
| 权重精度 | 自动（按文件）、BF16、FP16、FP32；GGUF 量化权重仅支持自动 |
| KV 精度 | 自动（Safetensors 跟随 `torch_dtype`，GGUF 用 F16）、BF16、FP16、FP8 |
| GPU 显存 | 选填，GiB；24/48/80/141/192 快捷芯片，留空时运行时开销按 80 GiB 单卡估算 |
| 推理引擎 | vLLM 或 SGLang；决定缓存布局、默认训批大小与计算图容量 |
| 张量并行 | 1–64；权重与 KV 按单卡显示，MoE 需另按专家并行复核 |
| 训批 token 数 | 256–131,072，留空按引擎与显存取默认（vLLM 2048/8192/16384，SGLang 2048/4096/8192/16384） |
| 投机解码 token | 0–16；草稿层会额外占缓存 |

## 估算口径

- **Safetensors 权重**：优先按 `*.safetensors.index.json` 选择分片；逐个读取所选文件的前 8 字节与头部 JSON，按 `data_offsets` 汇总字节数、按 `shape` 汇总元素数。精度转换只作用于 F64/F32/F16/BF16。
- **GGUF 权重**：读取头部、元数据与张量表；数据区起点按 `general.alignment` 对齐。每个张量的字节数取相邻张量偏移之差，最后一个张量取文件末尾，因此按实际文件字节统计而不依赖 ggml 类型表；元素数取各维乘积。量化文件不做精度转换，量化名取 `general.file_type`（缺失时取字节占比最大的张量类型）。仓库中的 `mmproj` 视觉投影文件不参与统计，结果中会提示。
- **ONNX 权重**：文件不超过 16 MiB 时解析 protobuf 图，按 TensorProto 的 `dims` 与数据类型汇总元素数和字节数；MatMulNBits / GatherBlockQuantized 通过 `bits` 属性还原参数量。超过 16 MiB 时不解析图，只累加 `.onnx` 与外部数据文件大小。工具读取 `past_`、`cache.`、`cache_params.` 等 KV 输入并按固定维度估算缓存；不读取 ONNX Runtime 的 arena、内核工作区与图优化开销，因此推荐显存偏乐观，结果中会给出警告。
- **本地目录**：只接受绝对路径，递归扫描 4 层、最多 20,000 个文件，跳过符号链接与点开头条目；只读取 `config.json`、`preprocessor_config.json`、Safetensors 头部、GGUF 头部与小的 ONNX 文件，不写文件、不联网。目录含 `model_index.json`（Diffusers 管线）时直接报错，本工具不估算扩散模型；含 `.onnx` 时按 ONNX 路径统计。
- **KV 缓存**：按 16 token 的页对齐统计。全注意力层占 `ceil(上下文/16) × 16 × 每 token 字节`；滑动窗口层只占存活 token `min(窗口−1+2×训批, 上下文)`，窗口短于上下文时多留一页。MLA 按 `kv_lora_rank + qk_rope_head_dim`；`fp8_ds_mla` 追加每 128 个值的 4 字节 scale 与第二份 RoPE key。张量并行按 KV 头分片，界面显示的是每卡的 KV（集群总量 ÷ 卡数）。
- **层类型来源**：依次读取 `layer_types`、`layers_block_type`、`local_layer_ids`、`sliding_window_pattern`、`hybrid_override_pattern`（`*` 全注意力、`M` 状态层、其余不缓存），再把 `kv_sharing_modes`、`kv_source_layers`、`num_kv_shared_layers` 标记的复用层置为不占缓存。`linear_attn_config` 缺省时补齐 KDA 的头维度与层类型。
- **状态缓存**：KDA 为卷积态 `(2×key头×key维 + value头×value维)×(卷积核−1+投机token)` 加递推态 `value头×key维×value维`，递推态按 `mamba_ssm_dtype`（通常 FP32）；Mamba 为 `inner×(kernel−1) + inner×state`；RWKV 类用 `hidden×(conv_L−1)`。状态层与注意力层混排时按最小层组分配，KDA 的块对齐为 128。
- **压缩/稀疏注意力**：`compress_ratios` 存在时按压缩比与 `kv_source_layer_ids` 逐层累加压缩页，`index_head_dim` 与 `index_source_layer_ids` 追加索引器缓存（每 128 维 4 字节 scale）；非共享布局再计入重叠窗口状态。引擎页面池随版本变化，结果固定给出提示。
- **张量并行与专家并行**：全注意力模型按 `ceil(KV头/TP)` 分片后乘回 TP；KDA 按线性头数分片；含短卷积时按 `max(1, TP/KV头)` 缩放注意力并重算卷积态。稠密权重（注意力、共享专家、路由器）按 `ceil(稠密/TP)` 均分；MoE 的路由专家按 EP 分片，每卡取 `ceil(专家数/EP)` 个完整专家（EP 取与 TP 相同，vLLM 会补齐到整除），专家数不能被 TP 整除时给出提示。GGUF 没有 EP，按层切分估算每卡份额。
- **引擎差异**：SGLang 的 KDA 状态走独立池，按 `状态层×单层状态×(槽位+1)×TP` 额外预留；训批默认值与计算图容量按各自规则取值，vLLM 在 120 GiB 以上默认 1024 并发序列，计算图与输出缓冲按该容量缩放。
- **张量并行口径**：界面上的权重、KV、开销与合计都是每卡数值；KV 由集群总量按卡数向上取整后摊回每卡。
- **GGUF**：层数、KV 头数、head_dim 与上下文取自元数据，仍用简化公式；缺少逐层 KV 头数时按最大值估算并给出提示。
- **编码器开销**（Safetensors 仓库）：存在 `vision_config` 或 `audio_config` 时读取 `preprocessor_config.json`，按最大图像或音频位置估算视觉塔/音频塔的激活占用：`位置数 × 2 × (4×hidden + (3|2)×intermediate)`，视觉再乘 1.5 的临时空间，并取视觉与音频中的较大值。图像位置优先取 `max_pixels`，其次 `max_soft_tokens`，否则按 `image_size`、动态切片与 224 默认边长推算；视觉位置上限为 `上下文 × merge²`。无法识别尺寸时给出警告，不猜测。
- **运行时开销**（文本模型）：按单卡分段经验模型计算激活、计算图与运行时预留。
  - 激活按上下文长度驱动：≤2048 token 按 `2048 × (6.6×intermediate/TP + 24×激活宽度)` 线性缩放，≥8192 token 起为 `workspace + 8192 × 13.2×激活宽度` 再加每 token 增量；512–8192 之间线性插值。
  - 激活宽度取 `(hidden + max(hidden, 头数×head_dim/TP)) / 2`；workspace 随张量并行按 `0.72/TP` 缩放，Hopper 档改用 `0.55 + 0.35/TP`（vLLM）或 `0.70 + 0.35/TP`（SGLang）。
  - 输出缓冲只算每请求最后一个 token 的 logits：`4 × vocab × batch`。
  - 计算图按 256/1024 两档 profile 插值，缩放系数用 `min(容量, 图容量)` 而不是容量本身；MoE 与 hybrid 模型按层追加 `5.6/12.9 MiB` 与 `7.6 MiB` 的图内存，多流模型取 `4×层数×缓存比例×(hidden×流数 + intermediate/TP)` 的下限。
  - 引擎差异：SGLang 使用 `0.9 GiB + token × (32×激活宽度 + 2.6×intermediate/TP)` 的独立激活式，并在运行时里追加 `(容量+1) × 声明上下文上限 × 4` 的 token 池（按模型声明值而非本次请求），默认并发 2048；vLLM 非 Hopper 默认 256、Hopper 1024。
  - 激活附加项：线性注意力/状态层按 `token × ceil(线性值头/TP) × 值头维 × 24`（SGLang 为 96）追加 scratch；`hc_mult` 多流按 `token × hidden × (流数−1) × 4` 追加。压缩注意力存在时再追加索引器分数占用。
  - 运行时附加项：RoPE 位置表（`声明上限 × head_dim × 2`）、启动余量 `max(1 GiB − 激活, 0)`、压缩注意力的分页缓冲，都计入运行时预留。
  - 张量并行：TP>1 时追加 NCCL 通信缓冲（按卡型 0.1 / 0.65 / 1.0 GiB，Hopper 另有 0.5 GiB×缓存比例）；MoE 模型仅在 TP>1 时追加 `token × 4 × hidden × 激活专家数`，DP 单卡不计。
  - GGUF：改用 llama.cpp 口径，`0.04 GiB + 4×512×(4×hidden + intermediate) + 2×512×声明上限` 的 compute buffer，加 0.13/0.24/0.47/0.60 GiB（按 16/24/≤100/≥120 GiB 分档）运行时预留，不计 CUDA 图。张量并行按层切分计算每卡份额（llama.cpp `-ts` 语义），取层数向上取整后最忙的那张卡。
- **推荐显存**：`ceil(合计 / 利用率)`。vLLM 取 0.90（`gpu_memory_utilization` 默认值），SGLang 取 0.88（`mem_fraction_static` 的探测回退值）。这里的利用率是整卡上限，不是「再留 10% 余量」。

### 已知边界

这是工程估算，不是实测峰值。激活按「整段上下文一次性前向」的假设线性外推；vLLM 实际以 `max_num_batched_tokens` 为步长做 chunked prefill，长上下文实测会低于本工具的数值。TP>1 时不单独估算专家并行（EP）带来的权重切分差异。

所有数值都是字节，界面显示 GiB。估算包含 KV 的页对齐，但不含 PagedAttention 的块内填充、CUDA 图的具体形状与内存碎片，因此与实测存在偏差；不同引擎、内核和并行策略也会改变占用。

## 缓存与自动刷新

- 元数据缓存：仓库清单、`config.json`、`preprocessor_config.json`、分片索引与 Safetensors 头部按`源｜仓库｜版本｜文件`缓存 10 分钟，最多 128 条，超出后先清过期再淘汰最旧；请求里带`refresh: true` 可绕过缓存。自动重算因此不会重复打 Hub，避免 429。
- 自动刷新：首次估算成功后，左侧参数变化在 120 ms 静默后自动重算；仓库或目录未填写完整时不触发。旧结果保留并标`参数已修改`，失败时只更新错误提示，不清空已有结果。
- 本地快照：本地目录同样缓存已解析模型，缓存键含文件名、大小与修改时间；只改上下文或批大小不会重新读取头部，改动权重文件会因修改时间变化而重新读取。
- 源回退：来源为 Hugging Face（或缺省）且请求报连接、超时、HTTP 等传输错误时，自动改用 HF-Mirror 重试一次；成功后结果标注来源为 HF-Mirror 并追加提示。参数校验类错误不触发回退。
- 构成视图：单环扇形（权重 / KV / 开销）+ 可展开的对齐表格，子项按精度、开销分段展开；点任一行在右栏看计算过程，列出层结构、每层每 token 字节、页对齐与结果。
- 曲线：一次估算后调用 `memory-sweep`（本地目录用 `memory-sweep-local`）取 12 个上下文档位的合计值，画成「合计随上下文变化」的堆叠面积图，并标出当前上下文位置。滑块的每次改动只重算工作负载，不重新读取元数据。

## 网络与安全

- 远程清单走现有 Hub 协议；`config.json`、分片索引、Safetensors 头部与 ONNX 文件使用 HTTP Range 请求，单次响应受 24 MiB 上限约束，单个仓库最多读取 64 个分片。GGUF 头部按 1 MiB、4 MiB、16 MiB、24 MiB 逐级扩大读取，直到元数据与张量表完整。
- 请求使用应用当前的代理设置；不支持 Range 的源直接报错，不整文件下载。
- 本地模式只读：不写缓存、不建记录、不改仓库；不发起网络请求。

## 来源与许可

估算方法与口径参考 [hf-mem](https://github.com/alvarobartt/hf-mem)（MIT，Copyright (c) 2026-present Alvaro Bartolome）。本实现为独立的 Rust 实现，不包含其源代码，数值不保证与 CLI 完全一致。README 的致谢一节记录来源。

## 验收

- Rust 单元测试覆盖 Safetensors 头部、GGUF 元数据与张量表解析、ONNX 图解析与 KV 输入、量化文件选择、视觉/音频编码器开销、精度转换、KV 页对齐、滑动窗口、层类型五种来源、状态缓存、压缩注意力（与上游用例逐字节对齐）、张量并行、嵌套 `text_config`、激活/图池/通信分支、GGUF llama.cpp 开销、本地目录读取与请求校验。
- 前端测试覆盖提交参数、引擎与并行度透传、快捷芯片、参数改动标记、本地模式、构成二级展开与计算过程、限制模态、结果渲染、本地校验与后端错误回显。
- 在线冒烟测试默认忽略，需要可访问 Hugging Face 的运行环境。