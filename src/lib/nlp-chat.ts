import { invoke } from "@tauri-apps/api/core";
import type { ChatMetadata, ChatRenderInput } from "./nlp-chat-render";
export * from "./nlp-chat-render";
export function loadChatMetadata(model: string, source: string): Promise<ChatMetadata> {
  return invoke("nlp_chat_template", { model, source });
}
export function renderChatInWorker(input: ChatRenderInput): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./nlp-chat.worker.ts", import.meta.url), { type: "module" });
    const timer = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("模板渲染超过 3 秒，已停止；请检查模板复杂度"));
    }, 3000);
    worker.onmessage = (event: MessageEvent<{ text?: string; error?: string }>) => {
      clearTimeout(timer);
      worker.terminate();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.text ?? "");
    };
    worker.onerror = () => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error("模板 Worker 无法运行"));
    };
    worker.postMessage(input);
  });
}
