// Isolated visual test data. This file is not part of production navigation.
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import LlmBenchmarkPage from "../../src/pages/LlmBenchmarkPage";
import type { BenchmarkRun } from "../../src/lib/llm-benchmark";
import "../../src/index.css";

const concurrency = [1, 2, 4, 8];
const run: BenchmarkRun = {
  id: "visual-test",
  createdAt: 1790136000,
  state: "completed",
  inFlight: 0,
  error: null,
  config: {
    endpoint: "http://localhost:11434/v1",
    model: "视觉验收数据",
    prompt: "仅用于图表渲染测试",
    concurrency,
    requests: 20,
    warmup: 0,
    timeoutSeconds: 60,
    maxTokens: 256,
    temperature: null,
    includeUsage: true,
  },
  stages: concurrency.map((n) => ({ concurrency: n, wallMs: 10000 + n * 1000 })),
  samples: concurrency.flatMap((n) =>
    Array.from({ length: 20 }, (_, index) => ({
      concurrency: n,
      index,
      warmup: false,
      status: index === 19 ? "timeout" : index === 18 ? "failed" : "success",
      queueMs: index * 12,
      durationMs: 300 + n * 140 + index * 20,
      firstContentMs: 80 + n * 20 + index * 5,
      firstReasoningMs: null,
      lastContentMs: 280 + n * 140 + index * 20,
      chunkIntervalsMs: [20, 30, 45],
      characters: 160,
      outputTokens: n === 4 ? null : 80,
      error: null,
    })),
  ),
};
const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
client.setQueryData(["llm-benchmarks"], [run]);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <button type="button" onClick={() => document.documentElement.classList.toggle("dark")}>
        切换验收主题
      </button>
      <LlmBenchmarkPage />
    </MemoryRouter>
  </QueryClientProvider>,
);
