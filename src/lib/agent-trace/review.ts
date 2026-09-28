import type { TraceReviewReport } from "@/lib/generated/ipc-types";
import { save } from "@tauri-apps/plugin-dialog";
import { syncFileSaveAllowlist, writeTextToFile } from "@/lib/tauri-commands";

export const reviewModes: Record<string, string> = {
  completion: "任务完成证据",
  root_cause: "失败根因",
  trajectory: "执行路径",
  constraints: "约束与用户纠正",
  context: "压缩前后检查",
  collaboration: "Agent 交接",
  full: "完整复盘",
};
export const reviewConfidence: Record<string, string> = {
  statistical: "统计信号",
  estimate: "文本估算",
  exact: "规则事实",
  heuristic: "启发式候选",
  supported: "证据支持",
  hypothesis: "待验证假设",
  unknown: "无法判断",
};
export function parseEvidenceId(id: string): { sessionId: string; line: number } | null {
  const match = /^(.*):L(\d+)$/.exec(id);
  return match ? { sessionId: match[1], line: Number(match[2]) } : null;
}
const escape = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
export function renderReviewReport(report: TraceReviewReport, includeEvidence: boolean): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Agent 复盘</title><style>body{font:14px/1.7 system-ui;margin:32px auto;padding:0 20px;max-width:1080px;color:#202020}article{border:1px solid #ddd;border-radius:8px;margin:16px 0;padding:16px}pre{white-space:pre-wrap;overflow-wrap:anywhere}small{color:#666}</style></head><body><h1>${escape(reviewModes[report.request.mode])}</h1><p>${escape(report.summary)}</p><small>${escape(report.model)} · ${escape(new Date(report.createdAt).toLocaleString())} · ${escape(report.analyzerVersion)} · ${report.stale ? "旧快照" : "保存的分析快照"}</small><p>LLM 判断不等于实际环境验收。此报告可能含会话内容。</p>${report.warnings.map((w) => `<p>${escape(w)}</p>`).join("")}${report.findings.map((f) => `<article><h2>${escape(f.title)}</h2><small>${escape(reviewConfidence[f.confidence])}</small><p>${escape(f.detail)}</p><p>建议：${escape(f.recommendation)}</p><p>验证：${escape(f.verification)}</p><small>证据：${f.evidenceIds.map(escape).join(" · ")}</small></article>`).join("")}<details><summary>来源版本</summary><pre>${escape(JSON.stringify(report.snapshots, null, 2))}</pre></details>${includeEvidence ? report.evidence.map((e) => `<details><summary>${escape(e.id)}${e.truncated ? " · 截断" : ""}</summary><pre>${escape(e.text)}</pre></details>`).join("") : "<p>未附带原文。证据编号需在工作台或源日志中查看。</p>"}</body></html>`;
}
export async function exportReviewReport(report: TraceReviewReport, includeEvidence: boolean) {
  const path = await save({ defaultPath: "agent-review.html", filters: [{ name: "HTML", extensions: ["html"] }] });
  if (!path) return;
  await syncFileSaveAllowlist(path);
  await writeTextToFile(renderReviewReport(report, includeEvidence), path);
}
