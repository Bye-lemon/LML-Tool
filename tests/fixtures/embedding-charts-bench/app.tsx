import { useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { TooltipProvider } from "@/components/ui/tooltip";
import { plots, type Plot } from "./data";
import "@/index.css";
import "./style.css";

const frames = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
function summary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    median: sorted[Math.floor(sorted.length / 2)],
    p95: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
    min: sorted[0],
    max: sorted.at(-1),
  };
}
export function start(engine: string, Renderer: ComponentType<{ plot: Plot; second: boolean }>) {
  function App() {
    const [scale, setScale] = useState(1);
    const [data, setData] = useState(() => plots(1));
    const [second, setSecond] = useState(true);
    const [epoch, setEpoch] = useState(0);
    const [mounted, setMounted] = useState(true);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState("");
    const [result, setResult] = useState<unknown>(null);
    const [history, setHistory] = useState<unknown[]>([]);
    const [dark, setDark] = useState(false);
    async function benchmark() {
      if (busy) return;
      setBusy(true);
      setResult(null);
      const samples: { kind: string; commitMs: number; settledMs: number }[] = [];
      const longTasks: number[] = [];
      const observer =
        typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes.includes("longtask")
          ? new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) longTasks.push(entry.duration);
            })
          : null;
      observer?.observe({ entryTypes: ["longtask"] });
      try {
        await document.fonts.ready;
        for (const kind of ["mount", "update", "toggle"] as const) {
          for (let i = 0; i < 15; i++) {
            setStatus(`${kind} · ${Math.max(0, i - 2)} / 12`);
            const prepared = plots(scale, i + 1);
            if (kind === "mount") {
              flushSync(() => setMounted(false));
              await frames();
            }
            await frames();
            const begin = performance.now();
            flushSync(() => {
              if (kind === "mount") {
                setData(prepared);
                setMounted(true);
                setEpoch((v) => v + 1);
                setSecond(true);
              }
              if (kind === "update") setData(prepared);
              if (kind === "toggle") setSecond(i % 2 === 0);
            });
            document.getElementById("plots")?.getBoundingClientRect();
            const commitMs = performance.now() - begin;
            await frames();
            if (i >= 3) samples.push({ kind, commitMs, settledMs: performance.now() - begin });
          }
        }
        const report = {
          engine,
          mode: import.meta.env.PROD ? "production" : "development",
          scale,
          charts: data.length,
          rows: data.reduce((s, p) => s + p.rows.length, 0),
          samplesPerKind: 12,
          warmupsPerKind: 3,
          userAgent: navigator.userAgent,
          viewport: [innerWidth, innerHeight],
          devicePixelRatio,
          visibility: document.visibilityState,
          timestamp: new Date().toISOString(),
          domNodes: document.querySelectorAll("#plots *").length,
          svgNodes: document.querySelectorAll("#plots svg *").length,
          measurements: Object.fromEntries(
            ["mount", "update", "toggle"].map((kind) => [
              kind,
              {
                commitMs: summary(samples.filter((x) => x.kind === kind).map((x) => x.commitMs)),
                settledMs: summary(samples.filter((x) => x.kind === kind).map((x) => x.settledMs)),
              },
            ]),
          ),
          longTasks: { count: longTasks.length, totalMs: longTasks.reduce((a, b) => a + b, 0) },
          samples,
          limits:
            "Synthetic render-kernel benchmark. Mount is warm-cache. Commit includes synchronous render and forced layout; settled includes two animation frames, not GPU paint timing. No native WebView2 or full workbench acceptance.",
        };
        setResult(report);
        setHistory((previous) => [...previous, report]);
        setStatus("评测完成");
      } catch (error) {
        setStatus(`评测失败：${String(error)}`);
      } finally {
        observer?.disconnect();
        setBusy(false);
      }
    }
    return (
      <TooltipProvider>
        <PageShell wide>
          <ToolPageHead
            title={`Embedding 图表评测 · ${engine}`}
            help="依据现有 Embedding 图表族重建的独立渲染内核。全部为确定性合成数据，12 张图同时挂载；不包含模型推理、向量计算、二维投影或完整 ChartWorkbench。"
            actions={
              <button
                className="bench-button"
                onClick={() => {
                  document.documentElement.classList.toggle("dark", !dark);
                  setDark(!dark);
                }}
              >
                {dark ? "浅色" : "深色"}
              </button>
            }
          />
          <div className="bench-controls">
            <a
              className="bench-button"
              href={
                engine === "Recharts"
                  ? "http://127.0.0.1:1436/tests/fixtures/embedding-charts-bench/tanstack.html"
                  : "http://127.0.0.1:1435/tests/fixtures/embedding-charts-bench/recharts.html"
              }
            >
              切换到 {engine === "Recharts" ? "TanStack" : "Recharts"}
            </a>
            <label>
              数据规模{" "}
              <select
                aria-label="数据规模"
                value={scale}
                disabled={busy}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  setScale(value);
                  setData(plots(value));
                  setResult(null);
                }}
              >
                <option value={1}>基准规模 ×1</option>
                <option value={4}>压力规模 ×4</option>
                <option value={16}>压力规模 ×16</option>
              </select>
            </label>
            <button className="bench-button" disabled={busy} onClick={() => setSecond(!second)}>
              切换第二系列
            </button>
            <button className="bench-button" disabled={busy} onClick={() => void benchmark()}>
              运行评测
            </button>
            <span role="status">{status}</span>
            <button
              className="bench-button"
              disabled={!history.length || busy}
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob([JSON.stringify(history, null, 2)], { type: "application/json" }),
                );
                const link = document.createElement("a");
                link.href = url;
                link.download = `embedding-bench-${engine.toLowerCase()}.json`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              保存测量记录
            </button>
          </div>
          <p className="text-muted-foreground mb-4 text-xs">
            确定性合成数据 · 12 图同时挂载 · {data.reduce((s, p) => s + p.rows.length, 0).toLocaleString()} 条数据行 ·{" "}
            {import.meta.env.PROD ? "生产模式" : "开发模式，耗时不可作为选型结论"}
          </p>
          {result !== null && (
            <details open className="mb-4 rounded-md border p-3">
              <summary>评测结果 JSON</summary>
              <pre id="benchmark-result" className="max-h-80 overflow-auto text-xs">
                {JSON.stringify(result, null, 2)}
              </pre>
            </details>
          )}
          <div id="plots" className="bench-grid" key={epoch}>
            {mounted &&
              data.map((plot) => (
                <section className="bench-plot" key={plot.id}>
                  <h2>{plot.title}</h2>
                  <Renderer plot={plot} second={second} />
                </section>
              ))}
          </div>
        </PageShell>
      </TooltipProvider>
    );
  }
  createRoot(document.getElementById("root")!).render(<App />);
}
