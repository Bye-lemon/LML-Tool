import type {
  TraceAnalysis,
  TraceMoment,
  TraceResources,
  TraceResourceTouch,
  TraceTurn,
} from "@/lib/generated/ipc-types";
import { analysis, begin } from "./agent-trace-data";

export const resourceTurns: TraceTurn[] = [
  {
    id: "a",
    title: "检查工作台结构与资源索引",
    line: 1,
    startedAt: begin - 1000,
    endedAt: begin + 4000,
    status: "completed",
    model: "gpt-5.4",
    effort: "high",
  },
  {
    id: "b",
    title: "实现时间轴并修复失败用例",
    line: 10,
    startedAt: begin + 6000,
    endedAt: begin + 12000,
    status: "completed",
    model: "gpt-5.4",
    effort: "high",
  },
  {
    id: "c",
    title: "验证回放与资源定位",
    line: 20,
    startedAt: begin + 15000,
    endedAt: begin + 19000,
    status: "completed",
    model: "gpt-5.4",
    effort: "high",
  },
];
const empty = { resultLine: null, category: "", status: "", tokens: null, contextTokens: null, contextWindow: null };
const entries: TraceMoment[] = resourceTurns.flatMap((turn, index) => [
  {
    ...empty,
    id: `${turn.id}-prompt`,
    turnId: turn.id,
    kind: "user",
    label: "用户输入",
    line: turn.line,
    start: turn.startedAt,
    end: turn.startedAt,
  },
  {
    ...empty,
    id: `${turn.id}-read`,
    turnId: turn.id,
    kind: "tool",
    label: "read_file",
    category: "read",
    line: turn.line + 1,
    resultLine: turn.line + 2,
    start: turn.startedAt! + 500,
    end: turn.startedAt! + 1800,
    status: "success",
  },
  {
    ...empty,
    id: `${turn.id}-write`,
    turnId: turn.id,
    kind: "tool",
    label: "apply_patch",
    category: "write",
    line: turn.line + 3,
    resultLine: turn.line + 4,
    start: turn.startedAt! + 2300,
    end: turn.startedAt! + 3500,
    status: index === 1 ? "failed" : "success",
  },
  {
    ...empty,
    id: `${turn.id}-usage`,
    turnId: turn.id,
    kind: "usage",
    label: "记录的模型请求",
    line: turn.line + 5,
    start: turn.startedAt! + 3600,
    end: turn.startedAt! + 3600,
    tokens: { input: 3000, cached: 1000, cacheWrite: 0, output: 500, reasoning: 100 },
    contextTokens: 12000 + index * 6000,
    contextWindow: 128000,
  },
  {
    ...empty,
    id: `${turn.id}-end`,
    turnId: turn.id,
    kind: "lifecycle",
    label: "执行结束",
    line: turn.line + 7,
    start: turn.endedAt,
    end: turn.endedAt,
  },
]);
export const turnAnalysis: TraceAnalysis = { ...analysis, turns: resourceTurns, parserVersion: 6 };
const paths = [
  "src/lib/agent-trace/resource-replay.ts",
  "src/components/agent-trace/TraceResourceTimeline.tsx",
  "tests/agent-trace-resource-replay.test.tsx",
];
const touch = (entry: TraceMoment, operation: string): TraceResourceTouch => ({
  line: entry.line,
  tool: entry.label,
  operation,
  status: entry.status,
  start: entry.start,
  end: entry.end,
});

/** Isolated synthetic data; scope uses the same native Turn IDs as production. */
export function turnResourceSnapshot(turnId: string | null): TraceResources {
  const scoped = entries.filter((entry) => turnId == null || entry.turnId === turnId);
  const calls = scoped.filter((entry) => entry.kind === "tool");
  const reads = calls.filter((entry) => entry.category === "read");
  const writes = calls.filter((entry) => entry.category === "write");
  const start = Math.min(...scoped.map((e) => e.start!));
  const end = Math.max(...scoped.map((e) => e.end!));
  const resources = [
    {
      id: "shared",
      kind: "file",
      label: "D:/fixture/src/AppLayout.tsx",
      calls: reads.length,
      touches: reads.map((e) => touch(e, "read")),
    },
    ...writes.map((entry) => ({
      id: entry.id,
      kind: "file",
      label: `D:/fixture/${paths[resourceTurns.findIndex((t) => t.id === entry.turnId)]}`,
      calls: 1,
      touches: [touch(entry, "write")],
    })),
    { id: "reads", kind: "tool", label: "read_file", calls: reads.length, touches: reads.map((e) => touch(e, "call")) },
    {
      id: "writes",
      kind: "tool",
      label: "apply_patch",
      calls: writes.length,
      touches: writes.map((e) => touch(e, "call")),
    },
  ];
  return {
    revision: analysis.revision,
    resources,
    toolCount: calls.length,
    totalTouches: calls.length * 2,
    warnings: [],
    replay: {
      entries: scoped,
      total: scoped.length,
      start,
      end,
      viewStart: start,
      viewEnd: end,
      unknownTimestamps: 0,
      buckets: Array.from({ length: 20 }, (_, index) => {
        const a = start + (index * (end - start)) / 20,
          b = start + ((index + 1) * (end - start)) / 20;
        const usage = scoped.find((e) => e.kind === "usage" && e.start! >= a && e.start! < b);
        const context = scoped.filter((e) => e.kind === "usage" && e.start! < b).at(-1)?.contextTokens ?? null;
        return {
          start: a,
          end: b,
          tokens: usage?.tokens ?? { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 },
          requests: usage ? 1 : 0,
          contextMax: context,
          pressureMax: context == null ? null : context / 128000,
          failures: 0,
          compactions: 0,
          errors: 0,
          largeOutputs: 0,
        };
      }),
    },
  };
}
