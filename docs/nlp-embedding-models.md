# Embedding 模型管理

入口：NLP → Embedding → 模型管理 → 从 Hugging Face 添加。

## 从 HF 添加模型

1. 在模型管理页选择下载源：`huggingface.co` 或 `hf-mirror.com`。请求沿用应用网络代理。
2. 输入 `组织/模型名` 或模型主页链接，以及分支、标签或提交 SHA，点击“检查仓库”。主页链接不包含 `tree` / `blob` 路径，版本单独填写。
3. 可选填写仓库内的权重路径，以选择 GGUF 量化版本或其他完整权重。留空按兼容 ONNX q8、Safetensors、PyTorch、其他 ONNX、GGUF 的顺序自动选择；分片 GGUF 指定 `-00001-of-` 首分片。
4. 检查结果显示具体提交、向量维度、权重文件和已知大小。核对 Pooling、Token 上限、Query 前缀和语料前缀后，点击“下载并验证”。分片索引的大小不是整个模型包大小。
5. 文件完整后先登记为“已缓存 · 待验证”；本地推理验证通过后才能用于语料建库、Query 编码和文本 Embedding 实验。可重复操作，持续添加其他仓库或同一仓库的不同版本。

修改仓库、版本、权重路径或下载源后，需要重新检查；下载使用检查时固定的提交 SHA，不随分支的新提交自动改变。模型登记保存 HF 仓库、提交和权重路径，内容及编码参数共同决定模型身份。

## 兼容范围与编码参数

- 支持无需登录的公开仓库；不运行仓库自定义代码。格式支持不意味着任意模型架构或任意生成模型都适合 Embedding，最终以本机运行库兼容性和实际推理验证为准。
- **ONNX**：已知大小不超过 512 MiB 的标准 BERT / XLM-R q8 模型沿用 Transformers.js / WASM。更大的权重、普通 ONNX 精度或未知大小的权重使用本机 ONNX Runtime CPU；输入必须提供 `last_hidden_state`，并带可加载的 Tokenizer 与配置。
- **Safetensors / PyTorch**：本机 Transformers + PyTorch CPU 直接加载 `model.safetensors`、`pytorch_model.bin`，或对应的 `.index.json` 与完整分片。只下载索引引用的权重及所需配置、分词器文件。PyTorch 采用 `weights_only=True`，所有格式均禁用 `trust_remote_code`；不将权重转换为 ONNX。
- **GGUF**：llama.cpp CPU 直接加载单文件或标准命名的完整分片；检查阶段从 GGUF 元数据读取架构、维度、上下文和已知 Pooling。分词器内置于 GGUF，无需另有 `tokenizer.json`。可指定仓库中的具体量化文件。
- 单文件最多 **64 GiB**，整个模型包最多 **128 GiB / 512 文件**；512 MiB 是轻量 ONNX 后端的分流阈值，已不再是 HF 模型下载上限。大权重流式写入磁盘，不经 WebView 传输。配置和 GGUF 元数据头最多 24 MiB；可用磁盘、内存和推理引擎限制仍需满足。
- 从模型配置读取向量维度和序列长度，结合 Tokenizer 与 `sentence_bert_config.json` 的限制取较小范围；GGUF 读取自身元数据。当前实验支持 2–4096 维、最多 8192 Tokens，用户选择的 Token 上限包含前缀与特殊 Token，不能超过检查出的范围。
- 从 `1_Pooling/config.json` 读取单一 mean、cls，本机模型另支持 last；缺失时要求明确选择。包含额外 Dense 层、其他池化组合或自定义 Sentence Transformers 模块的仓库会被拒绝，避免遗漏模型必要的向量变换。
- 从 `config_sentence_transformers.json` 的 `prompts.query` 与 `prompts.passage` / `prompts.document` 读取可识别前缀，其余情况需按模型卡填写。末尾空格按原样保留；留空表示不添加前缀。自动读取配置不能代替核对模型卡的训练约定。

下载按响应大小和累计字节数双重限流；仓库提供文件大小和 LFS SHA-256 时还会核对这些值。使用暂存目录，完整下载后才登记新模型，取消或失败会清理本次暂存文件。原有模型不被覆盖。文件已缓存但验证失败时，可在模型卡片点击“校验模型”重试本地推理，查看具体失败原因。

## 本机运行环境与生命周期

- 首次添加本机模型或点击“校验模型”时，通过 `uv` 准备隔离的 Python 3.12 环境，沿用应用网络代理。需要可用的 `uv`；GGUF 运行库从源码安装时还需要 Windows C++ 生成工具（Visual Studio / MSVC）。准备失败保留完整模型缓存，供修复环境后重新验证。
- 固定依赖：Transformers 4.57.6、PyTorch 2.8.0、ONNX Runtime 1.22.1、llama-cpp-python 0.3.35。正常实验使用离线环境和本地权重，不在线读取模型或补下载依赖。
- 本机推理每次加载一批输入，结束后退出进程并释放模型；同一检索实验的所有 Query 只加载一次模型。逐条编码保持独立，返回各条 Token 数、实际输入 IDs、截断后文本和归一化向量。Query 耗时为该条编码耗时，不重复计入整批模型加载时间。
- 取消任务会终止本次受管理的进程树。错误、取消或超时不发布部分实验结果；原始文本保持不变。运行临时文件包含本次输入文本，任务结束后清理。
- 向量库保存完整模型描述和运行协议指纹，模型格式、内容或编码参数变化后需要重新建库。

## 开发验证

- `npm test -- tests/nlp-embedding-hub.test.ts tests/nlp-embedding-hub-ui.test.tsx tests/nlp-embedding-models.test.ts tests/nlp-embedding-native-session.test.ts tests/nlp-embedding-lab.test.tsx tests/nlp-retrieval-explorer-ui.test.tsx`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib nlp_embedding --offline`
- 可选真实接口检查：`cargo test --manifest-path src-tauri/Cargo.toml --lib nlp_embedding_hub::tests::live_public_hub_metadata --offline -- --ignored --nocapture`。仅读取公开仓库清单和配置，不下载权重或登记模型；设置 `LML_TEST_HF_SOURCE=hf-mirror` 可检查镜像源。
- 真实离线 PyTorch / Safetensors 回归：在上述 Transformers / PyTorch 环境运行 `python tests/embedding_native_runtime_test.py`，覆盖单文件、分片、格式间向量一致性、前缀、Token 预算与截断。
- 真实离线 GGUF 回归：在包含上述 PyTorch 和 llama-cpp-python 的环境运行 `python tests/embedding_gguf_runtime_test.py`。将 `LML_GGUF_CONVERTER` 指向该版本官方源码中的 `vendor/llama.cpp/convert_hf_to_gguf.py`；测试自行构造极小模型，不下载或导入用户模型。

接口参考：[HF Hub API](https://huggingface.co/docs/hub/api)、[Transformers 模型加载](https://huggingface.co/docs/transformers/v4.57.1/main_classes/model)、[llama-cpp-python Embedding API](https://llama-cpp-python.readthedocs.io/en/latest/api-reference/)、[Transformers.js 自定义模型](https://huggingface.co/docs/transformers.js/v3.8.1/custom_usage)。
