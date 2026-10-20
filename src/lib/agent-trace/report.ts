import { emptyNativeCost, type NativeCost } from "./native-pricing";
import type { TraceAnalysis } from "@/lib/generated/ipc-types";
import { priceLabel } from "./pricing";
import { count, duration, percent, usd } from "./metrics";
import { save } from "@tauri-apps/plugin-dialog";
import { syncFileSaveAllowlist, writeTextToFile } from "@/lib/tauri-commands";

const escape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
/** Aggregate-only report: prompts, commands, results, source paths and native IDs
 * are deliberately outside the export schema. Raw evidence stays in the viewer. */
export function renderTraceReport(analysis: TraceAnalysis, scope: string, cost: NativeCost = emptyNativeCost): string {
  const s = analysis.summary;
  const d = analysis.diagnostics;
  const metrics = [
    ["输入 Token", count(s.tokens.input)],
    ["缓存读取 Token", count(s.tokens.cached)],
    ["缓存写入 Token", count(s.tokens.cacheWrite)],
    ["输出 Token（含推理）", count(s.tokens.output)],
    ["推理 Token", count(s.tokens.reasoning)],
    ["API 等价成本（USD）", usd(cost.usd)],
    ["价格覆盖率", percent(cost.coverage)],
    ["执行活动时间", duration(s.activeMs)],
    ["工具调用 / 失败", `${s.toolCount} / ${s.failedTools}`],
    ["重复调用 / 同参数重试", `${s.repeatedTools} / ${s.retries}`],
    ["上下文压缩", count(s.compactions)],
    ["峰值上下文占用", percent(s.peakContextRatio)],
  ];
  const priceSnapshots = cost.rows
    .map((row, i) => {
      const p = row.price;
      if (!p) return `<p>组合 ${i + 1}：${escape(row.reason)}</p>`;
      return `<details><summary>组合 ${i + 1} · ${escape(priceLabel(p))} · ${escape(p.checkedAt)}</summary><p>来源：${escape(p.source)}<br>快照：${escape(p.snapshot || (p.missingTarget ? "目录价目不存在" : "用户固定价格"))}<br>匹配：${escape(row.matchNote || "按已记录服务商匹配")}<br>状态：${escape(row.reason || "可计价")}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escape(JSON.stringify({ provider: p.provider, model: p.model, binding: p.binding ? { application: p.binding.application, scope: p.binding.sourceId ? "source" : p.binding.application ? "application" : "global" } : undefined, rates: p.rates, input: p.input, cached: p.cached, cacheWrite: p.cacheWrite, output: p.output, longThreshold: p.longThreshold, longInputMultiplier: p.longInputMultiplier, longOutputMultiplier: p.longOutputMultiplier, warnings: p.warnings }, null, 2))}</pre></details>`;
    })
    .join("");
  const max = Math.max(1, ...s.toolGroups.map((g) => g.count));
  const chart = s.toolGroups
    .slice(0, 12)
    .map(
      (g, i) =>
        `<text x="0" y="${i * 27 + 16}" fill="#c5c5c5" font-size="11">工具 ${i + 1}</text><rect x="68" y="${i * 27 + 3}" width="${(g.count / max) * 320}" height="17" rx="3" fill="#60cdff"/><text x="${(g.count / max) * 320 + 76}" y="${i * 27 + 16}" fill="#ffffff" font-size="11">${g.count}</text>`,
    )
    .join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Agent Trace 分析报告</title><style>body{margin:0;background:#272727;color:#ffffff;font:14px/1.65 system-ui,sans-serif}main{max-width:1000px;margin:auto;padding:40px 24px}h1{font-size:30px}h2{margin-top:32px;font-size:18px}.muted{color:#c5c5c5}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.metric{border:1px solid #414141;border-radius:8px;padding:14px}.metric strong{display:block;margin-top:6px;font-size:21px;font-variant-numeric:tabular-nums}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid #414141;padding:10px}svg{max-width:100%}a{color:#75d5ff}@media print{body{background:white;color:black}.muted{color:#555}}</style></head><body><main><p class="muted">LML TOOL / AGENT TRACE</p><h1>Agent Trace 分析报告</h1><p>范围：${escape(scope)} · ${escape(new Date().toLocaleString("zh-CN"))}</p><p class="muted">此报告仅包含汇总指标，不含提示词、命令、工具结果、路径或会话 ID。执行结束不表示任务验收通过。成本为 Token API 等价估算，不是订阅实付金额。</p><div class="grid">${metrics.map(([label, value]) => `<div class="metric"><span class="muted">${escape(label)}</span><strong>${escape(value)}</strong></div>`).join("")}</div><h2>工具调用分布（前 12 类）</h2><svg viewBox="0 0 480 ${Math.max(30, Math.min(12, s.toolGroups.length) * 27)}" role="img" aria-label="工具调用分布">${chart}</svg><p class="muted">工具名称以编号代替，避免自定义工具名称泄露业务信息。</p><h2>计价结果</h2><p>可计价 ${cost.rows.filter((r) => r.usd != null).length} / ${cost.rows.length} 个模型及计价条件组合。${cost.complete ? "已记录用量价格覆盖完整。" : "存在缺失价格或用量条件，金额仅为已知部分。"}</p><h2>计价快照</h2>${priceSnapshots}<h2>完整性</h2><table><tbody>${[
    ["已索引 / 来源字节", `${d.indexedBytes} / ${d.sourceBytes}`],
    ["待完成尾行字节", d.pendingBytes],
    ["损坏行 / 超大行", `${d.malformedLines} / ${d.oversizedLines}`],
    ["未识别事件", d.unknownEvents],
    ["未归因用量记录", d.unattributedUsage],
    ["解析器版本", analysis.parserVersion],
  ]
    .map(([k, v]) => `<tr><th>${escape(k)}</th><td>${escape(v)}</td></tr>`)
    .join(
      "",
    )}</tbody></table><p class="muted">字节覆盖不保证所有事件语义均被识别。时间指标来自日志时间戳；未配对工具的耗时保持未知。</p></main></body></html>`;
}
export async function exportTraceReport(analysis: TraceAnalysis, scope: string, cost: NativeCost): Promise<boolean> {
  const path = await save({
    defaultPath: `agent-trace-${new Date().toISOString().slice(0, 10)}.html`,
    filters: [{ name: "HTML 分析报告", extensions: ["html"] }],
  });
  if (!path) return false;
  await syncFileSaveAllowlist(path);
  await writeTextToFile(renderTraceReport(analysis, scope, cost), path);
  return true;
}
