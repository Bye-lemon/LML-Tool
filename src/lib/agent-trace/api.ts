import { invokeCommand } from "@/lib/command-error";
import type {
  TraceAnalysis,
  TraceCatalog,
  TraceEventPage,
  TraceToolPage,
  TraceTool,
  TraceResources,
  TraceUsagePage,
  TracePageRequest,
  TraceEvidence,
  TracePrice,
  TracePriceStatus,
  TracePricePolicy,
  TraceExplorerRequest,
  TraceExplorer,
  TraceInsights,
  TraceFamily,
  TraceReviewRequest,
  TraceReviewRules,
  TraceReviewPacket,
  TraceReviewReport,
} from "@/lib/generated/ipc-types";

export const traceApi = {
  resources: (sessionId: string, turnId: string | null) =>
    invokeCommand<TraceResources>("agent_trace_resources", { sessionId, turnId }),
  reviewRules: (request: TraceReviewRequest) =>
    invokeCommand<TraceReviewRules>("agent_trace_review_rules", { request }),
  prepareReview: (request: TraceReviewRequest) =>
    invokeCommand<TraceReviewPacket>("agent_trace_review_prepare", { request }),
  runReview: (packetId: string) => invokeCommand<TraceReviewReport>("agent_trace_review_run", { packetId }),
  cancelReview: (packetId: string) => invokeCommand<boolean>("agent_trace_review_cancel", { packetId }),
  reviews: (sessionId: string) => invokeCommand<TraceReviewReport[]>("agent_trace_review_reports", { sessionId }),
  tool: (sessionId: string, line: number) => invokeCommand<TraceTool>("agent_trace_tool", { sessionId, line }),
  explorer: (request: TraceExplorerRequest) => invokeCommand<TraceExplorer>("agent_trace_explorer", { request }),
  insights: (request: TracePageRequest) => invokeCommand<TraceInsights>("agent_trace_insights", { request }),
  family: (sessionId: string) => invokeCommand<TraceFamily>("agent_trace_family", { sessionId }),
  scan: () => invokeCommand<TraceCatalog>("agent_trace_scan"),
  analyze: (sessionId: string, turnId: string | null = null) =>
    invokeCommand<TraceAnalysis>("agent_trace_analyze", { sessionId, turnId }),
  events: (request: TracePageRequest) => invokeCommand<TraceEventPage>("agent_trace_events", { request }),
  tools: (request: TracePageRequest) => invokeCommand<TraceToolPage>("agent_trace_tools", { request }),
  usage: (request: TracePageRequest) => invokeCommand<TraceUsagePage>("agent_trace_usage", { request }),
  evidence: (sessionId: string, line: number, offset = 0) =>
    invokeCommand<TraceEvidence>("agent_trace_evidence", { sessionId, line, offset }),
  pick: (kind: "file" | "directory", application?: string) =>
    invokeCommand<string | null>("agent_trace_pick", { kind, application: application ?? null }),
  pricePolicy: () => invokeCommand<TracePricePolicy>("agent_trace_price_policy"),
  savePricePolicy: (policy: TracePricePolicy) => invokeCommand<void>("agent_trace_save_price_policy", { policy }),
  prices: () => invokeCommand<TracePrice[]>("agent_trace_prices"),
  priceStatus: () => invokeCommand<TracePriceStatus>("agent_trace_price_status"),
  updatePrices: () => invokeCommand<TracePriceStatus>("agent_trace_update_prices"),
  savePrices: (prices: TracePrice[]) => invokeCommand<void>("agent_trace_save_prices", { prices }),
  async upload(
    file: File,
    onProgress: (value: number) => void,
    signal?: AbortSignal,
    application?: string,
  ): Promise<string> {
    if (!/\.(jsonl|zstd|zst)$/i.test(file.name)) throw new Error("仅支持 JSONL / Zstd 日志");
    if (file.size > 4 * 1024 ** 3) throw new Error("单文件不能超过 4 GiB");
    const id = await invokeCommand<string>("agent_trace_upload_begin", {
      name: file.name,
      application: application ?? null,
    });
    let finished = false;
    try {
      for (let offset = 0; offset < file.size; offset += 256 * 1024) {
        if (signal?.aborted) throw new Error("导入已取消");
        const bytes = Array.from(new Uint8Array(await file.slice(offset, offset + 256 * 1024).arrayBuffer()));
        await invokeCommand("agent_trace_upload_chunk", { id, offset, bytes });
        onProgress(Math.min(1, (offset + bytes.length) / file.size));
      }
      if (signal?.aborted) throw new Error("导入已取消");
      const result = await invokeCommand<string | null>("agent_trace_upload_finish", { id, abort: false });
      finished = true;
      if (!result) throw new Error("未能导入会话");
      return result;
    } finally {
      if (!finished) await invokeCommand("agent_trace_upload_finish", { id, abort: true }).catch(() => undefined);
    }
  },
};

export const traceQuery = {
  catalog: ["agent-trace", "catalog"] as const,
  prices: ["agent-trace", "prices"] as const,
  pricePolicy: ["agent-trace", "price-policy"] as const,
  analysis: (id: string, turn: string | null) => ["agent-trace", "analysis", id, turn] as const,
};
