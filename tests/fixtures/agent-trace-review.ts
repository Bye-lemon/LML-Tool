import type { TraceReviewPacket, TraceReviewReport, TraceReviewRules } from "@/lib/generated/ipc-types";
import { analysis } from "./agent-trace-data";
export const reviewRules: TraceReviewRules = {
  revision: analysis.revision,
  eventCount: 12,
  toolCount: 3,
  availability: ["Codex / WorkBuddy / DSH 共用证据模型；任务终态不等于验收。"],
  warnings: [],
  native: [],
  steps: [],
  findings: [
    {
      category: "error",
      title: "参数或格式错误",
      detail: "1 条明确失败，调整参数后成功。",
      confidence: "heuristic",
      evidenceIds: ["fixture:L6"],
      recommendation: "",
      verification: "",
    },
  ],
};
export const reviewPacket: TraceReviewPacket = {
  id: "packet-fixture",
  request: { sessionId: "fixture", turnId: "a", mode: "completion", focusLine: null, includeFamily: false },
  snapshots: [{ sessionId: "fixture", revision: analysis.revision }],
  application: "codex",
  endpoint: "http://localhost:9999/v1/chat/completions",
  model: "test-review-model",
  evidence: [
    {
      id: "fixture:L6",
      sessionId: "fixture",
      turnId: "a",
      line: 6,
      kind: "tool_result",
      text: "Process exited with code 1",
      truncated: false,
    },
  ],
  rules: reviewRules.findings,
  relationships: [],
  warnings: ["合成测试证据，不会调用外部模型。"],
  omittedEvents: 0,
  estimatedTokens: 200,
};
export const reviewReport: TraceReviewReport = {
  id: reviewPacket.id,
  request: reviewPacket.request,
  snapshots: reviewPacket.snapshots,
  model: reviewPacket.model,
  endpoint: reviewPacket.endpoint,
  createdAt: 1789977600000,
  analyzerVersion: "trace-review-1",
  stale: false,
  summary: "验证命令失败，尚无任务完成证据。",
  findings: [
    {
      category: "completion",
      title: "验收证据不足",
      detail: "无法判断产物是否达到要求，日志仅包含失败的验证。",
      confidence: "unknown",
      evidenceIds: ["fixture:L6"],
      recommendation: "修正问题后重新验证。",
      verification: "检查最终修改对应的验证结果。",
    },
  ],
  evidence: reviewPacket.evidence,
  warnings: reviewPacket.warnings,
};
