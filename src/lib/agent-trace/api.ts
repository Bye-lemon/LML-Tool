import { invokeCommand } from "@/lib/command-error";
import type {
  TraceAnalysis,
  TraceCatalog,
  TraceEventPage,
  TraceToolPage,
  TraceTool,
  TraceUsagePage,
  TracePageRequest,
  TraceEvidence,
  TracePrice,
  TraceExplorerRequest,
  TraceExplorer,
  TraceInsights,
  TraceFamily,
} from "@/lib/generated/ipc-types";

export const traceApi = {
  tool: (sessionId: string, line: number) => invokeCommand<TraceTool>("codex_trace_tool", { sessionId, line }),
  explorer: (request: TraceExplorerRequest) => invokeCommand<TraceExplorer>("codex_trace_explorer", { request }),
  insights: (request: TracePageRequest) => invokeCommand<TraceInsights>("codex_trace_insights", { request }),
  family: (sessionId: string) => invokeCommand<TraceFamily>("codex_trace_family", { sessionId }),
  scan: () => invokeCommand<TraceCatalog>("codex_trace_scan"),
  analyze: (sessionId: string, turnId: string | null = null) =>
    invokeCommand<TraceAnalysis>("codex_trace_analyze", { sessionId, turnId }),
  events: (request: TracePageRequest) => invokeCommand<TraceEventPage>("codex_trace_events", { request }),
  tools: (request: TracePageRequest) => invokeCommand<TraceToolPage>("codex_trace_tools", { request }),
  usage: (request: TracePageRequest) => invokeCommand<TraceUsagePage>("codex_trace_usage", { request }),
  evidence: (sessionId: string, line: number, offset = 0) =>
    invokeCommand<TraceEvidence>("codex_trace_evidence", { sessionId, line, offset }),
  pick: (kind: "file" | "directory") => invokeCommand<string | null>("codex_trace_pick", { kind }),
  prices: () => invokeCommand<TracePrice[]>("codex_trace_prices"),
  savePrices: (prices: TracePrice[]) => invokeCommand<void>("codex_trace_save_prices", { prices }),
  async upload(file: File, onProgress: (value: number) => void, signal?: AbortSignal): Promise<string> {
    if (!/\.(jsonl|zstd|zst)$/i.test(file.name)) throw new Error("仅支持 Codex JSONL / Zstd 日志");
    if (file.size > 4 * 1024 ** 3) throw new Error("单文件不能超过 4 GiB");
    const id = await invokeCommand<string>("codex_trace_upload_begin", { name: file.name });
    let finished = false;
    try {
      for (let offset = 0; offset < file.size; offset += 256 * 1024) {
        if (signal?.aborted) throw new Error("导入已取消");
        const bytes = Array.from(new Uint8Array(await file.slice(offset, offset + 256 * 1024).arrayBuffer()));
        await invokeCommand("codex_trace_upload_chunk", { id, offset, bytes });
        onProgress(Math.min(1, (offset + bytes.length) / file.size));
      }
      if (signal?.aborted) throw new Error("导入已取消");
      const result = await invokeCommand<string | null>("codex_trace_upload_finish", { id, abort: false });
      finished = true;
      if (!result) throw new Error("未能导入会话");
      return result;
    } finally {
      if (!finished) await invokeCommand("codex_trace_upload_finish", { id, abort: true }).catch(() => undefined);
    }
  },
};

export const traceQuery = {
  catalog: ["agent-trace", "catalog"] as const,
  prices: ["agent-trace", "prices"] as const,
  analysis: (id: string, turn: string | null) => ["agent-trace", "analysis", id, turn] as const,
};
