import type { TraceResources, TraceExplorer, TraceMoment } from "@/lib/generated/ipc-types";
import { begin, analysis } from "./agent-trace-data";

export const resourceFixture: TraceResources = {
  revision: analysis.revision,
  get replay() {
    return resourceReplayFixture;
  },
  toolCount: 15,
  totalTouches: 15,
  warnings: [],
  resources: [
    ...[
      "src/main.tsx",
      "src/AppLayout.tsx",
      "src/lib/agent-trace/api.ts",
      "src/lib/agent-trace/resources.ts",
      "src/components/agent-trace/TraceResources.tsx",
      "src/index.css",
      "src-tauri/src/agent_trace/parser.rs",
      "src-tauri/src/agent_trace/resources.rs",
      "tests/agent-trace-resources.test.tsx",
      "AGENTS.md",
      "package.json",
    ].map((path, i) => ({
      id: `file-${i}`,
      kind: "file",
      label: `D:/fixture/${path}`,
      calls: 1,
      touches: [
        {
          line: i + 5,
          tool: i % 2 ? "apply_patch" : "read_file",
          operation: i % 2 ? "write" : "read",
          status: i === 1 ? "failed" : "success",
          start: begin + i * 1000,
          end: begin + i * 1000 + 900,
        },
      ],
    })),
    {
      id: "tool-1",
      kind: "tool",
      label: "exec_command",
      calls: 1,
      touches: [
        { line: 30, tool: "exec_command", operation: "call", status: "success", start: begin, end: begin + 2000 },
      ],
    },
    {
      id: "mcp-1",
      kind: "mcp",
      label: "mcp__codegraph__query",
      calls: 1,
      touches: [
        {
          line: 32,
          tool: "mcp__codegraph__query",
          operation: "call",
          status: "success",
          start: begin,
          end: begin + 500,
        },
      ],
    },
    {
      id: "web-1",
      kind: "web",
      label: "github.com",
      calls: 1,
      touches: [{ line: 34, tool: "fetch", operation: "reference", status: "unknown", start: null, end: null }],
    },
    {
      id: "command-1",
      kind: "command",
      label: "cargo",
      calls: 1,
      touches: [
        { line: 36, tool: "exec_command", operation: "call", status: "success", start: begin, end: begin + 10000 },
      ],
    },
  ],
};

const replayEntries: TraceMoment[] = resourceFixture.resources.flatMap((r) =>
  r.touches.map((t) => ({
    id: `tool-${t.line}`,
    kind: "tool",
    label: t.tool,
    turnId: "a",
    line: t.line,
    resultLine: t.line + 1,
    start: t.start,
    end: t.end,
    category:
      t.operation === "read"
        ? "read"
        : t.operation === "write"
          ? "write"
          : r.kind === "mcp"
            ? "mcp"
            : r.kind === "web"
              ? "web"
              : "shell",
    status: t.status,
    tokens: null,
    contextTokens: null,
    contextWindow: null,
  })),
);
replayEntries.push(
  {
    id: "user",
    kind: "user",
    label: "用户输入",
    turnId: "a",
    line: 1,
    resultLine: null,
    start: begin - 1000,
    end: begin - 1000,
    category: "",
    status: "",
    tokens: null,
    contextTokens: null,
    contextWindow: null,
  },
  {
    id: "compact",
    kind: "compaction",
    label: "上下文压缩",
    turnId: "a",
    line: 25,
    resultLine: null,
    start: begin + 7000,
    end: begin + 7000,
    category: "",
    status: "",
    tokens: null,
    contextTokens: null,
    contextWindow: null,
  },
  {
    id: "usage",
    kind: "usage",
    label: "记录的模型请求",
    turnId: "a",
    line: 26,
    resultLine: null,
    start: begin + 8000,
    end: begin + 8000,
    category: "",
    status: "",
    tokens: { input: 3200, cached: 1600, cacheWrite: 0, output: 500, reasoning: 200 },
    contextTokens: 16000,
    contextWindow: 128000,
  },
);
export const resourceReplayFixture: TraceExplorer = {
  start: begin - 1000,
  end: begin + 11000,
  viewStart: begin - 1000,
  viewEnd: begin + 11000,
  entries: replayEntries,
  total: replayEntries.length,
  unknownTimestamps: 1,
  buckets: Array.from({ length: 12 }, (_, i) => ({
    start: begin - 1000 + i * 1000,
    end: begin + i * 1000,
    tokens: {
      input: i === 9 ? 3200 : 0,
      cached: i === 9 ? 1600 : 0,
      cacheWrite: 0,
      output: i === 9 ? 500 : 0,
      reasoning: i === 9 ? 200 : 0,
    },
    requests: i === 9 ? 1 : 0,
    contextMax: i >= 9 ? 16000 : null,
    pressureMax: i >= 9 ? 0.125 : null,
    failures: i === 2 ? 1 : 0,
    compactions: i === 8 ? 1 : 0,
    errors: 0,
    largeOutputs: 0,
  })),
};
