import { env, pipeline, mean_pooling, type FeatureExtractionPipeline } from "@huggingface/transformers";
import wasmModule from "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs?url";
import wasmBinary from "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url";
import {
  EMBEDDING_MODELS,
  embeddingUnits,
  vectorMetrics,
  type EmbeddingConfig,
  type EmbeddingResult,
  type EmbeddingUnit,
} from "./nlp-embedding";

env.allowLocalModels = true;
env.useFSCache = false;
env.useBrowserCache = false;
env.useCustomCache = true;
const wasm = env.backends.onnx.wasm;
if (!wasm) throw new Error("ONNX WASM 后端不可用。");
wasm.wasmPaths = { mjs: wasmModule, wasm: wasmBinary };
wasm.numThreads = 1;
wasm.proxy = false;
let current: { key: string; extractor: FeatureExtractionPipeline } | null = null;
let native = false;
let nativeFailure = "";
let sequence = 0;
const pending = new Map<number, { resolve: (value: ArrayBuffer) => void; reject: (error: Error) => void }>();
function modelURL(key: string) {
  try {
    const url = new URL(key);
    if (!["hf-mirror.com", "huggingface.co"].includes(url.hostname)) return null;
    const model = EMBEDDING_MODELS.find((item) => url.pathname.startsWith(`/${item.id}/resolve/${item.revision}/`));
    if (!model) return null;
    const file = url.pathname.split(`/resolve/${model.revision}/`)[1];
    if (!["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"].includes(file))
      return null;
    return { model: model.id, file, canonical: `https://huggingface.co${url.pathname}` };
  } catch {
    return null;
  }
}
env.customCache = {
  async match(key: string) {
    const parsed = modelURL(key);
    if (!parsed) return undefined;
    if (native) {
      const id = ++sequence;
      const data = await new Promise<ArrayBuffer>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        self.postMessage({ type: "file", id, model: parsed.model, file: parsed.file });
      }).catch((error: Error) => {
        nativeFailure = error.message;
        throw error;
      });
      return new Response(data);
    }
    if (typeof caches === "undefined") throw new Error("当前环境不支持模型缓存，请使用桌面应用或安全的浏览器地址。");
    return (await (await caches.open("lml-embedding-v1")).match(parsed.canonical)) ?? undefined;
  },
  async put(key: string, response: Response) {
    if (native) return;
    const parsed = modelURL(key);
    if (parsed) await (await caches.open("lml-embedding-v1")).put(parsed.canonical, response);
  },
};

self.onmessage = async (event: MessageEvent) => {
  if (event.data.type === "file-result") {
    const item = pending.get(event.data.id);
    if (item) {
      pending.delete(event.data.id);
      if (event.data.error) item.reject(new Error(event.data.error));
      else item.resolve(event.data.buffer);
    }
    return;
  }
  if (event.data.type !== "run") return;
  const { left, right, config } = event.data as { left: string; right: string; config: EmbeddingConfig };
  native = event.data.native;
  nativeFailure = "";
  env.allowLocalModels = native || config.offline;
  // A missing offline cache entry must not fetch the SPA's /models fallback.
  env.localModelPath = "file:///lml-embedding-cache/";
  env.allowRemoteModels = !native && !config.offline;
  try {
    const model = EMBEDDING_MODELS.find((item) => item.id === config.model);
    if (!model) throw new Error("请选择已验证的本地 embedding 模型。");
    const leftInput = embeddingUnits(left, config.units),
      rightInput = embeddingUnits(right, config.units);
    env.remoteHost = config.source === "hf-mirror" ? "https://hf-mirror.com/" : "https://huggingface.co/";
    const key = `${model.id}@${model.revision}`;
    if (current?.key !== key) {
      if (current) {
        await current.extractor.dispose();
        current = null;
      }
      self.postMessage({ type: "progress", detail: "加载量化模型与分词器…", phase: "loading" });
      const extractor = await pipeline("feature-extraction", model.id, {
        revision: model.revision,
        dtype: "q8",
        device: "wasm",
        local_files_only: native || config.offline,
        progress_callback: (progress) => self.postMessage({ type: "progress", phase: "loading", ...progress }),
      });
      current = { key, extractor };
    }
    const extractor = current.extractor;
    const configuredMax = Number(extractor.tokenizer.model_max_length);
    const effectiveMaxTokens =
      Number.isFinite(configuredMax) && configuredMax > 0 ? Math.min(model.maxTokens, configuredMax) : model.maxTokens;
    const leftPrefix = model.prefix ? "query: " : "";
    const rightPrefix = model.prefix ? (config.mode === "retrieval" ? "passage: " : "query: ") : "";
    const all = [
      ...leftInput.map((x) => ({ ...x, prefix: leftPrefix })),
      ...rightInput.map((x) => ({ ...x, prefix: rightPrefix })),
    ];
    const encoded = all.map((x) => extractor.tokenizer.encode(x.prefix + x.text));
    const lengths = encoded.map((ids) => ids.length);
    const over = lengths.findIndex((length) => length > effectiveMaxTokens);
    if (over >= 0 && !config.allowTruncation)
      throw new Error(
        `第 ${over < leftInput.length ? "A" : "B"} 侧第 ${all[over].index + 1} 条为 ${lengths[over]} Tokens，超过模型预算 ${effectiveMaxTokens}；请缩小输入或显式允许截断。`,
      );
    const units: EmbeddingUnit[] = [];
    const start = performance.now();
    // Dynamic q8 activations can depend on other rows and padding in a batch.
    // Encode independently so the same input has the same representation.
    for (let offset = 0; offset < all.length; offset++) {
      const batch = all.slice(offset, offset + 1);
      const inputs = extractor.tokenizer(
        batch.map((x) => x.prefix + x.text),
        { padding: true, truncation: true, max_length: effectiveMaxTokens },
      );
      // Transformers.js v3 truncates after post-processing. Preserve the terminal
      // SEP/EOS of these pinned single-sequence BERT / XLM-R model templates.
      const expectedSpecials = model.prefix ? [0, 2] : [101, 102];
      for (let row = 0; row < batch.length; row++) {
        const original = encoded[offset + row];
        if (original.length <= effectiveMaxTokens) continue;
        if (original[0] !== expectedSpecials[0] || original.at(-1) !== expectedSpecials[1])
          throw new Error("模型特殊 Token 模板发生变化，无法保证截断保留边界。");
        const width = inputs.input_ids.dims[1];
        (inputs.input_ids.data as BigInt64Array)[row * width + width - 1] = BigInt(expectedSpecials[1]);
      }
      const output = await extractor.model(inputs);
      if (!output.last_hidden_state) throw new Error("模型没有输出 last_hidden_state，无法执行已约定的 mean pooling。");
      const vectors = mean_pooling(output.last_hidden_state, inputs.attention_mask)
        .normalize(2, -1)
        .tolist() as number[][];
      const ids = inputs.input_ids.tolist() as bigint[][];
      const masks = inputs.attention_mask.tolist() as bigint[][];
      vectors.forEach((vector, index) => {
        if (vector.length !== model.dimensions) throw new Error("实际向量维度与模型约定不一致。");
        const inputIds = ids[index].filter((_, i) => Number(masks[index][i]) === 1).map(Number);
        units.push({
          text: batch[index].text,
          index: batch[index].index,
          tokens: lengths[offset + index],
          usedTokens: inputIds.length,
          inputIds,
          encodedText: extractor.tokenizer.decode(inputIds, { skip_special_tokens: false }),
          vector,
        });
      });
      self.postMessage({
        type: "progress",
        phase: "encoding",
        detail: `已编码 ${units.length} / ${all.length} 条`,
        completed: units.length,
        total: all.length,
      });
    }
    const a = units.slice(0, leftInput.length),
      b = units.slice(leftInput.length);
    const result: EmbeddingResult = {
      schemaVersion: 1,
      config,
      revision: model.revision,
      runtime: `Transformers.js ${env.version} / ONNX WASM CPU`,
      dtype: "q8",
      pooling: "mean",
      normalized: true,
      dimensions: model.dimensions,
      batchSize: 1,
      effectiveMaxTokens,
      truncationSide: "right",
      leftPrefix,
      rightPrefix,
      inferenceMs: performance.now() - start,
      left: a,
      right: b,
      matrix: a.map((x) => b.map((y) => vectorMetrics(x.vector, y.vector).cosine)),
      createdAt: new Date().toISOString(),
    };
    self.postMessage({ type: "result", result });
  } catch (error) {
    self.postMessage({
      type: "error",
      error:
        nativeFailure ||
        (!native && error instanceof TypeError && /fetch/i.test(error.message)
          ? "浏览器无法读取模型文件，请检查网络和下载源的跨域限制。HF-Mirror 下载建议在桌面应用中使用，它通过本地下载接口获取文件。"
          : error instanceof Error
            ? error.message
            : String(error)),
    });
  }
};
