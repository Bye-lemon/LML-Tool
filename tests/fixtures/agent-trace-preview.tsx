// Isolated visual fixture. Synthetic records are never loaded by the product.
import { MemoryRouter } from "react-router-dom";
import CodexTracePage from "@/pages/agent-trace/CodexTracePage";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TraceOverview } from "@/components/agent-trace/TraceOverview";
import { TraceTimeline } from "@/components/agent-trace/TraceTimeline";
import { TraceTokens } from "@/components/agent-trace/TraceTokens";
import { TraceDiagnostics } from "@/components/agent-trace/TraceDiagnostics";
import { TraceEvidenceDialog } from "@/components/agent-trace/TraceEvidenceDialog";
import { traceApi } from "@/lib/agent-trace/api";
import { TraceAgents } from "@/components/agent-trace/TraceAgents";
import { renderTraceWorkbook } from "@/lib/agent-trace/report-workbook";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/index.css";

import { analysis, calls, tokens, begin, explorer, insights, family } from "./agent-trace-data";
traceApi.tool = async (_session, line) => calls.find((c) => c.callLine === line)!;
traceApi.scan = async () => ({
  sessions: [analysis.session, { ...analysis.session, id: "fixture-2", title: "检查导出报告的边界条件" }],
  sources: [],
  warnings: [],
});
traceApi.prices = async () => [];
traceApi.tools = async (r) => {
  const filtered = calls.filter(
    (c) =>
      !r.kind ||
      r.kind === "all" ||
      (r.kind === "failed"
        ? c.status === "failed"
        : r.kind === "repeated"
          ? c.repeated
          : r.kind === "retry"
            ? c.retryOf
            : true),
  );
  return { items: filtered, total: filtered.length };
};
traceApi.usage = async () => ({
  items: Array.from({ length: 6 }, (_, i) => ({
    line: 4 + i * 5,
    turnId: "a",
    timestamp: begin + i * 9000,
    model: "gpt-5.4",
    provider: "openai",
    serviceTier: "default",
    tokens: { ...tokens, input: 20000 + i * 1000, cached: 15000, output: 2000 },
    contextTokens: 20000 + i * 5000,
    contextWindow: 258400,
    attributed: true,
  })),
  total: 6,
});
traceApi.events = async () => ({
  items: [
    {
      line: 2,
      turnId: "a",
      timestamp: begin,
      kind: "user",
      eventType: "event_msg/user_message",
      text: "验证日志解析与结果展示",
      toolId: null,
      duplicate: false,
      truncated: false,
    },
  ],
  total: 1,
});
traceApi.evidence = async (_id, line) => ({
  line,
  offset: 0,
  text: JSON.stringify(
    { type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: "npm run typecheck" } },
    null,
    2,
  ),
  totalBytes: 200,
  truncated: false,
});
traceApi.analyze = async (sessionId) => ({
  ...structuredClone(analysis),
  session: {
    ...analysis.session,
    id: sessionId,
    title: sessionId === "fixture-2" ? "检查导出报告的边界条件" : analysis.session.title,
  },
});
traceApi.explorer = async (r) => ({
  ...structuredClone(explorer),
  entries: explorer.entries.slice(r.offset, r.offset + r.limit),
});
traceApi.insights = async () => structuredClone(insights);
traceApi.family = async () => structuredClone(family);
const report = renderTraceWorkbook(
  { analysis, explorer, insights, family, previews: [], warnings: [] },
  [],
  "合成测试",
  { includeFamily: true, includePreviews: false },
);
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
client.setQueryData(["agent-trace", "catalog"], {
  sessions: [analysis.session, { ...analysis.session, id: "fixture-2", title: "检查导出报告的边界条件" }],
  sources: [],
  warnings: [],
});
client.setQueryData(["agent-trace", "prices"], []);
client.setQueryData(["agent-trace", "analysis", "fixture", null], analysis);
client.setQueryData(["agent-trace", "analysis", "fixture", "a"], analysis);
for (const turn of [null, "a"]) {
  client.setQueryData(["agent-trace", "analysis", "fixture-2", turn], {
    ...structuredClone(analysis),
    session: { ...analysis.session, id: "fixture-2", title: "检查导出报告的边界条件" },
  });
}
function Preview() {
  const [tab, setTab] = useState("workbench");
  const [dark, setDark] = useState(true);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  const [line, setLine] = useState<number | null>(null);
  return (
    <div className={dark ? "dark" : ""}>
      <main className="bg-background text-foreground min-h-screen space-y-5 p-6">
        <h1 className="text-xl font-semibold">Codex 分析 · 组件验证</h1>
        <nav className="flex flex-wrap gap-4">
          {["workbench", "overview", "timeline", "tokens", "diagnostics", "agents", "report"].map((t) => (
            <button key={t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
          <button onClick={() => setDark(!dark)}>切换主题</button>
        </nav>
        {tab === "workbench" && (
          <MemoryRouter initialEntries={["/agent-trace/codex?session=fixture"]}>
            <CodexTracePage />
          </MemoryRouter>
        )}
        {tab === "overview" && (
          <TraceOverview
            analysis={analysis}
            sessions={[analysis.session]}
            onTurn={() => setTab("timeline")}
            onSession={() => {}}
            onEvidence={setLine}
          />
        )}
        {tab === "timeline" && <TraceTimeline analysis={analysis} turnId={null} onEvidence={setLine} />}
        {tab === "tokens" && <TraceTokens analysis={analysis} turnId={null} prices={[]} onEvidence={setLine} />}
        {tab === "diagnostics" && (
          <TraceDiagnostics analysis={analysis} turnId={null} onEvidence={setLine} onRaw={() => setTab("timeline")} />
        )}
        {tab === "agents" && (
          <TraceAgents
            sessionId="fixture"
            revision="fixture"
            onSession={() => setTab("timeline")}
            onEvidence={(_id, l) => setLine(l)}
            onLocate={() => setTab("timeline")}
          />
        )}
        {tab === "report" && <iframe title="离线报告" srcDoc={report} className="h-[900px] w-full border" />}
        {line != null && <TraceEvidenceDialog sessionId="fixture" line={line} onClose={() => setLine(null)} />}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
      <Preview />
    </TooltipProvider>
  </QueryClientProvider>,
);
