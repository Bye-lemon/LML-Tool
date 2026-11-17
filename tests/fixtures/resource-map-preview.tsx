// Isolated fixture, never imported by the product.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { TraceResources } from "@/components/agent-trace/TraceResources";
import { traceApi } from "@/lib/agent-trace/api";
import { turnAnalysis, turnResourceSnapshot } from "./agent-trace-turns";
import "@/index.css";
traceApi.resources = async (_id, turnId) => turnResourceSnapshot(turnId);
const client = new QueryClient();
function Preview() {
  const params = new URLSearchParams(location.search);
  const [dark, setDark] = useState(params.get("theme") !== "light");
  const [message, setMessage] = useState("");
  const [turnId, setTurnId] = useState<string | null>(null);
  return (
    <div className={dark ? "dark" : ""}>
      <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Agent 工作台 · 资源地图</h1>
          <Button variant="outline" onClick={() => setDark((v) => !v)}>
            切换主题
          </Button>
        </div>
        <p className="text-muted-foreground text-sm">组件验证 · 合成会话</p>
        <TraceResources
          initialMapLayout={params.get("layout") === "radial" ? "radial" : "structured"}
          key={turnId ?? "all"}
          analysis={turnAnalysis}
          turnId={turnId}
          onTurn={setTurnId}
          onEvidence={(line) => setMessage(`查看证据 L${line}`)}
          onLocate={(focus) => setMessage(`定位轨迹 L${focus.line}`)}
        />
        {message && <p role="status">{message}</p>}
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
