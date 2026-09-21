// Visual-only fixture: native IPC is mocked; no model is downloaded or registered.
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { EmbeddingHubDialog } from "../../src/components/nlp/EmbeddingHubDialog";
import "../../src/index.css";

Object.defineProperty(window, "isTauri", { value: true, configurable: true });
mockIPC((command) => {
  if (command === "nlp_embedding_begin") return 1;
  if (command === "nlp_embedding_hub_inspect")
    return {
      repository: "preview/model",
      revision: "0123456789abcdef0123456789abcdef01234567",
      architecture: "bert",
      dimensions: 384,
      maxTokens: 512,
      pooling: null,
      queryPrefix: "",
      passagePrefix: "",
      weightFile: "onnx/model_quantized.onnx",
      weightBytes: 24500000,
      backend: "wasm",
      warnings: [
        "仓库未提供可识别的 Pooling 配置，请按模型卡选择 mean 或 cls。",
        "未识别到任务前缀；需要指令前缀的模型请按模型卡填写，留空表示不添加。",
      ],
    };
  if (command === "nlp_embedding_hub_download") throw new Error("视觉测试夹具不执行模型下载。");
  if (command === "nlp_embedding_cache_list") return [];
  return null;
});
createRoot(document.getElementById("root")!).render(
  <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
    <h1 className="text-xl font-semibold">HF 模型弹窗 · 视觉测试夹具</h1>
    <p className="text-muted-foreground text-sm">仅检查布局，不连接 HF 或执行模型下载。</p>
    <EmbeddingHubDialog disabled={false} source="huggingface" />
  </main>,
);
