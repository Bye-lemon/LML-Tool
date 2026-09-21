import type { TraceModelUsage, TracePrice, TraceSummary, TraceTokens } from "@/lib/generated/ipc-types";

export const PRICE_CHECKED_AT = "2026-09-15";
export const PRICE_SOURCE = "https://developers.openai.com/api/docs/pricing";
const price = (
  model: string,
  input: number,
  cached: number,
  output: number,
  cacheWrite: number | null,
  long = false,
): TracePrice => ({
  model,
  input,
  cached,
  output,
  cacheWrite,
  longThreshold: long ? 272000 : null,
  longInputMultiplier: long ? 2 : 1,
  longOutputMultiplier: long ? 1.5 : 1,
  source: PRICE_SOURCE,
  checkedAt: PRICE_CHECKED_AT,
});
// A versioned local price snapshot, never fetched during session analysis.
// Exact model names only; unknown providers/models require explicit custom prices.
export const DEFAULT_PRICES: TracePrice[] = [
  price("gpt-6-astra", 10, 1, 50, 12.5, true),
  price("gpt-5.6-sol", 4, 0.4, 20, 5, true),
  price("gpt-5.6-terra", 2, 0.2, 12, 2.5, true),
  price("gpt-5.6-luna", 0.2, 0.02, 1.2, 0.25, true),
  price("gpt-5.4", 2.5, 0.25, 15, null, true),
  price("gpt-5.3-codex", 1.75, 0.175, 14, null),
];
export interface CostRow {
  usage: TraceModelUsage;
  price: TracePrice | null;
  usd: number | null;
  reason: string;
  long: boolean;
  tierMultiplier: number;
}
export function costRows(models: TraceModelUsage[], overrides: TracePrice[]): CostRow[] {
  const prices = new Map([...DEFAULT_PRICES, ...overrides].map((p) => [p.model, p]));
  const custom = new Set(overrides.map((p) => p.model));
  return models.map((usage) => {
    const p = prices.get(usage.model) ?? null;
    const tokens = usage.tokens;
    const isLong =
      p?.longThreshold != null && (usage.model === "gpt-5.4" ? usage.sessionLongContext : usage.contextBand === "long");
    const tier = usage.serviceTier.toLowerCase();
    const tierMultiplier = ["priority", "fast"].includes(tier) ? 2 : ["batch", "flex"].includes(tier) ? 0.5 : 1;
    let reason = "";
    if (!p) reason = "模型单价未知";
    else if (!custom.has(usage.model) && usage.provider !== "openai") reason = "服务商未确认，需自定义单价";
    else if (tokens.cached + tokens.cacheWrite > tokens.input || tokens.reasoning > tokens.output)
      reason = "Token 分类超出总量，无法可靠计价";
    else if (tokens.cacheWrite > 0 && p.cacheWrite == null) reason = "缺少缓存写入单价";
    else if (p.longThreshold != null && !usage.contextKnown) reason = "缺少逐次上下文用量，无法确定长上下文价格";
    else if (tier && !["default", "auto", "standard", "priority", "fast", "batch", "flex"].includes(tier))
      reason = "未知服务等级";
    const inputMultiplier = isLong ? (p?.longInputMultiplier ?? 1) : 1;
    const outputMultiplier = isLong ? (p?.longOutputMultiplier ?? 1) : 1;
    const usd =
      reason || !p
        ? null
        : ((((tokens.input - tokens.cached - tokens.cacheWrite) * p.input +
            tokens.cached * p.cached +
            tokens.cacheWrite * (p.cacheWrite ?? 0)) *
            inputMultiplier +
            tokens.output * p.output * outputMultiplier) *
            tierMultiplier) /
          1_000_000;
    return { usage, price: p, usd, reason, long: isLong, tierMultiplier };
  });
}
export function costTotal(summary: TraceSummary, overrides: TracePrice[]) {
  const rows = costRows(summary.models, overrides);
  const known = rows.filter((r) => r.usd != null);
  const pricedTokens = known.reduce((n, r) => n + r.usage.tokens.input + r.usage.tokens.output, 0);
  const totalTokens = summary.tokens.input + summary.tokens.output;
  return {
    rows,
    usd: known.length ? known.reduce((n, r) => n + (r.usd ?? 0), 0) : null,
    complete: summary.usagePoints > 0 && known.length === rows.length,
    coverage: totalTokens > 0 ? pricedTokens / totalTokens : null,
  };
}
export const count = (n: number) => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(n);
export const compact = (n: number) =>
  new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const usd = (n: number | null) => (n == null ? "未知" : `$${n.toFixed(n < 1 ? 4 : 2)}`);
export const percent = (n: number | null) => (n == null ? "未知" : `${(n * 100).toFixed(1)}%`);
export function duration(n: number | null) {
  if (n == null) return "未知";
  if (n < 1000) return `${Math.round(n)} ms`;
  if (n < 60000) return `${(n / 1000).toFixed(1)} s`;
  if (n < 3600000) return `${Math.floor(n / 60000)}m ${Math.floor((n % 60000) / 1000)}s`;
  return `${Math.floor(n / 3600000)}h ${Math.floor((n % 3600000) / 60000)}m`;
}
export function dateTime(n: number | null) {
  return n == null ? "时间未知" : new Date(n).toLocaleString("zh-CN", { hour12: false });
}
export function tokenParts(tokens: TraceTokens) {
  return [
    {
      name: "未缓存输入",
      value: Math.max(0, tokens.input - tokens.cached - tokens.cacheWrite),
      color: "var(--chart-1)",
    },
    { name: "缓存读取", value: tokens.cached, color: "var(--chart-2)" },
    { name: "缓存写入", value: tokens.cacheWrite, color: "var(--chart-3)" },
    { name: "可见输出", value: Math.max(0, tokens.output - tokens.reasoning), color: "var(--chart-4)" },
    { name: "推理输出", value: tokens.reasoning, color: "var(--chart-5)" },
  ];
}
export const kindLabels: Record<string, string> = {
  user: "用户",
  assistant: "助手",
  reasoning: "推理摘要",
  tool: "工具调用",
  tool_result: "工具结果",
  usage: "Token",
  context: "上下文",
  compaction: "压缩",
  lifecycle: "执行状态",
  metadata: "会话元数据",
  error: "错误",
  plan: "计划",
  system: "系统",
  developer: "开发者指令",
  unknown: "未识别事件",
  malformed: "损坏行",
  oversized: "超大行",
};
export const statusLabels: Record<string, string> = {
  completed: "执行结束",
  running: "未结束",
  aborted: "中断",
  failed: "失败",
  success: "成功",
  unknown: "未知",
};
export const categoryLabels: Record<string, string> = {
  shell: "命令",
  read: "读取",
  write: "修改",
  search: "搜索",
  web: "联网",
  mcp: "MCP",
  agent: "Agent",
  other: "其他",
};
