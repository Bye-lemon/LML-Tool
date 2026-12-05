# 显存估算

入口：资产中心 → 显存估算（`/assets/memory`）。

只读取仓库清单、`config.json`、Safetensors 头部、GGUF 元数据或 ONNX 图结构，不下载权重。输出权重、KV 缓存与运行时开销的分解，给出推荐显存，并在填写 GPU 显存时判断是否放得下。

## 能力边界

| 支持 | 暂不支持 |
| --- | --- |
| Transformers Safetensors 文本模型（含分片） | PyTorch pickle 权重 |
| GGUF 文本模型（含分片与多种量化） | ONNX Runtime 运行时开销 |
| ONNX 权重与 KV 缓存输入 | 线性注意力状态缓存 |
| Diffusers Safetensors 组件权重与阶段激活峰值 | ControlNet、LoRA、IP-Adapter 等可选组件 |
| 本地目录离线估算（Safetensors、GGUF） | 本地 ONNX、本地 Diffusers |
| 生成式模型的 KV 缓存、滑动窗口层、MLA 缓存 | |
| 视觉/音频编码器运行时开销（按配置自动识别） | |

仓库中没有任何可识别权重时直接报错，不回退到按文件大小猜测。仓库含多个 GGUF 量化文件或多个 ONNX 文件组时，先在“权重文件”中读取并选择一组；未选择时优先 Safetensors，其次唯一一组 GGUF 或 ONNX。

## 输入

| 字段 | 说明 |
| --- | --- |
| 来源 | 远程 Hugging Face / HF-Mirror，或本地目录 |
| 模型仓库 | 远程模式下的 `组织/仓库`，分支、标签或 40 位提交 SHA |
| 本地目录 | 本地模式下的绝对路径；只读扫描，不发网络请求 |
| 权重文件 | 可选；读取仓库后按文件或分片组选择，默认“自动” |
| 上下文长度 | 留空使用 `config.json`、GGUF 元数据或 ONNX 声明值；低于 32 无效 |
| 批大小 | 1–256，默认 1 |
| 图像边长 | 仅 Diffusers；64–4096，留空按管线默认（SD 1.5 为 512，SDXL/SD3/Flux 为 1024） |
| 权重精度 | 自动（按文件）、BF16、FP16、FP32；GGUF 量化权重仅支持自动 |
| KV 精度 | 自动（Safetensors 跟随 `torch_dtype`，GGUF 用 F16）、BF16、FP16、FP8 |
| GPU 显存 | 选填，GiB；留空时运行时开销按 80 GiB 单卡估算 |

## 估算口径

- **Safetensors 权重**：优先按 `*.safetensors.index.json` 选择分片；逐个读取所选文件的前 8 字节与头部 JSON，按 `data_offsets` 汇总字节数、按 `shape` 汇总元素数。精度转换只作用于 F64/F32/F16/BF16。
- **GGUF 权重**：读取头部、元数据与张量表；数据区起点按 `general.alignment` 对齐。每个张量的字节数取相邻张量偏移之差，最后一个张量取文件末尾，因此按实际文件字节统计而不依赖 ggml 类型表；元素数取各维乘积。量化文件不做精度转换，量化名取 `general.file_type`（缺失时取字节占比最大的张量类型）。仓库中的 `mmproj` 视觉投影文件不参与统计，结果中会提示。
- **ONNX 权重**：文件不超过 16 MiB 时解析 protobuf 图，按 TensorProto 的 `dims` 与数据类型汇总元素数和字节数；MatMulNBits / GatherBlockQuantized 通过 `bits` 属性还原参数量。超过 16 MiB 时不解析图，只累加 `.onnx` 与外部数据文件大小。工具读取 `past_`、`cache.`、`cache_params.` 等 KV 输入并按固定维度估算缓存；不读取 ONNX Runtime 的 arena、内核工作区与图优化开销，因此推荐显存偏乐观，结果中会给出警告。
- **Diffusers 权重**：读取 `model_index.json`，逐组件累加各自目录下的 Safetensors 头部，得到按头部统计的精确权重字节；仅支持 Safetensors 组件，组件只有 pickle 权重时无法估算。激活峰值取文本编码、UNet/Transformer 去噪、VAE 解码三个阶段的最大值，不累加三个阶段；再固定预留 1.5 GiB 覆盖 CUDA 上下文、框架工作区与分配器碎片。去噪与 VAE 阶段的公式见下一节。结果同时给出组件构成与全部假设。
- **本地目录**：只接受绝对路径，递归扫描 4 层、最多 20,000 个文件，跳过符号链接与点开头条目；只读取 `config.json`、`preprocessor_config.json`、Safetensors 头部与 GGUF 头部，不写文件、不联网。目前支持本地 Safetensors 与 GGUF，本地 ONNX/Diffusers 尚未开放。
- **KV 缓存**：每层 `2 × KV 头数 × head_dim × 精度字节 × 有效长度 × 批大小`。滑动窗口层取 `min(上下文, 窗口)`；MLA 按 `kv_lora_rank + qk_rope_head_dim` 的单潜向量计算；线性注意力层只计数、不估算状态，并提示结果可能偏低。GGUF 的层数、KV 头数、head_dim 与上下文取自元数据；缺少逐层 KV 头数时按最大值估算并给出提示。
- **编码器开销**（Safetensors 仓库）：存在 `vision_config` 或 `audio_config` 时读取 `preprocessor_config.json`，按最大图像或音频位置估算视觉塔/音频塔的激活占用：`位置数 × 2 × (4×hidden + (3|2)×intermediate)`，视觉再乘 1.5 的临时空间，并取视觉与音频中的较大值。图像位置优先取 `max_pixels`，其次 `max_soft_tokens`，否则按 `image_size`、动态切片与 224 默认边长推算；视觉位置上限为 `上下文 × merge²`。无法识别尺寸时给出警告，不猜测。
- **运行时开销**（文本模型）：按单卡 vLLM 的分段经验模型计算激活、计算图与运行时预留；批大小会限制参与计算图的序列数。
- **推荐显存**：`ceil(合计 / 0.9)`，与 vLLM 默认 `gpu_memory_utilization=0.90` 对齐。

### Diffusers 阶段模型

| 阶段 | 峰值公式 | 说明 |
| --- | --- | --- |
| 文本编码 | `批 × token 上限 × hidden × 字节 × 4` | token 上限取 `max_position_embeddings` 等声明值 |
| UNet 去噪 | `批 × 最高分辨率块元素数 × 字节 × 16` | 最高分辨率块为 `block_out_channels` 首项在 latent 分辨率的特征图；16 覆盖残差、skip 与注意力工作区 |
| Transformer 去噪 | `批 × token 数 × hidden × 字节 × 8` | token 数按 `图像边长 / (8 × patch_size)` 计算 |
| VAE 解码 | `批 × 最高解码层元素数 × 字节 × 3` | 解码输入、skip 与输出同时驻留 |

这是工程估算，不是实测峰值。它假设 BF16/FP16 激活、内存高效注意力、无 VAE tiling、无 CPU/磁盘 offload；开启 VAE tiling 或 offload 会降低峰值，使用未识别的自定义管线则可能偏离。组件权重不包含 ControlNet、LoRA、IP-Adapter 等可选组件。

所有数值都是字节，界面显示 GiB。估算不包含分页块对齐、PagedAttention 的块填充、CUDA 图的具体形状，因此与实测存在偏差；不同引擎、内核和并行策略也会改变占用。

## 网络与安全

- 远程清单走现有 Hub 协议；`config.json`、分片索引、Safetensors 头部与 ONNX 文件使用 HTTP Range 请求，单次响应受 24 MiB 上限约束，单个仓库最多读取 64 个分片。GGUF 头部按 1 MiB、4 MiB、16 MiB、24 MiB 逐级扩大读取，直到元数据与张量表完整。
- 请求使用应用当前的代理设置；不支持 Range 的源直接报错，不整文件下载。
- 本地模式只读：不写缓存、不建记录、不改仓库；不发起网络请求。

## 来源与许可

估算方法与口径参考 [hf-mem](https://github.com/alvarobartt/hf-mem)（MIT，Copyright (c) 2026-present Alvaro Bartolome）。本实现为独立的 Rust 实现，不包含其源代码，数值不保证与 CLI 完全一致。README 的致谢一节记录来源。

## 验收

- Rust 单元测试覆盖 Safetensors 头部、GGUF 元数据与张量表解析、ONNX 图解析与 KV 输入、量化文件选择、视觉/音频编码器开销、精度转换、KV 公式、滑动窗口、嵌套 `text_config`、Diffusers 阶段公式、本地目录读取与请求校验。
- 前端测试覆盖提交参数、本地模式、Diffusers 组件与假设渲染、结果渲染、本地校验与后端错误回显。
- 在线冒烟测试默认忽略，需要可访问 Hugging Face 的运行环境。
