import type { TracePrice, TraceSummary, TraceTokens } from "@/lib/generated/ipc-types";

export { costRows } from "./pricing";
import { costRows } from "./pricing";
export function costTotal(summary: TraceSummary, overrides: TracePrice[]) {
  const rows = costRows(summary.models, overrides);
  const known = rows.filter((r) => r.usd != null);
  const pricedTokens = known.reduce((n, r) => n + r.pricedTokens, 0);
  const totalTokens = summary.tokens.input + summary.tokens.output;
  return {
    rows,
    usd: known.length ? known.reduce((n, r) => n + (r.usd ?? 0), 0) : null,
    complete: summary.usagePoints > 0 && known.length === rows.length && rows.every((r) => !r.reason),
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
