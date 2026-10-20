import type { TraceExplorer, TraceMoment, TraceResource, TraceTurn } from "@/lib/generated/ipc-types";
import { traceApi } from "./api";

export type ResourceReplayCursor = { axis: "time" | "step"; value: number; line?: number } | null;
export interface ResourceReplayPoint {
  line: number;
  time: number | null;
  label: string;
  result: boolean;
  moment: TraceMoment;
}
export const REPLAY_LIMIT = 20000;

export interface ReplayTurnBand {
  turn: TraceTurn;
  number: number;
  start: number | null;
  end: number | null;
  pointIndex: number | null;
}

/** The selected Turn status follows the cursor; the overview retains native final state. */
export function replayTurnStatus(
  band: ReplayTurnBand,
  points: ResourceReplayPoint[],
  cursor: ResourceReplayCursor,
  value: number,
): string {
  if (cursor == null) return band.turn.status;
  let completion = -1;
  for (let index = points.length - 1; index >= 0; index--) {
    const point = points[index];
    if (
      point.moment.turnId === band.turn.id &&
      point.moment.kind === "lifecycle" &&
      (band.turn.endedAt == null || point.time === band.turn.endedAt)
    ) {
      completion = index;
      break;
    }
  }
  if (cursor.axis === "step") {
    if (completion >= 0 && value >= completion) return band.turn.status;
  } else if (band.turn.endedAt != null) {
    if (
      value > band.turn.endedAt ||
      (value === band.turn.endedAt &&
        (cursor.line == null || (completion >= 0 && cursor.line >= points[completion].line)))
    )
      return band.turn.status;
  }
  return band.turn.endedAt == null && band.turn.status !== "running" ? "unknown" : "running";
}

/** Keep native Turn identity and global numbering, including empty/untimed Turns. */
export function replayTurnBands(
  turns: TraceTurn[],
  points: ResourceReplayPoint[],
  axis: "time" | "step",
  scope: string | null,
): ReplayTurnBand[] {
  const byTurn = new Map<string, number[]>();
  points.forEach((point, index) => {
    const indices = byTurn.get(point.moment.turnId) ?? [];
    indices.push(index);
    byTurn.set(point.moment.turnId, indices);
  });
  return turns.flatMap((turn, index) => {
    if (scope != null && turn.id !== scope) return [];
    const indices = byTurn.get(turn.id) ?? [];
    const first = indices[0] ?? null;
    const last = indices.at(-1) ?? null;
    const a = first == null ? null : axis === "step" ? first : points[first].time;
    const b = last == null ? null : axis === "step" ? last : points[last].time;
    const starts = axis === "time" ? [turn.startedAt, a].filter((v): v is number => v != null) : a == null ? [] : [a];
    const ends = axis === "time" ? [turn.endedAt, b].filter((v): v is number => v != null) : b == null ? [] : [b];
    const start = starts.length ? Math.min(...starts) : null;
    const end = ends.length ? Math.max(...ends) : start;
    return [
      {
        turn,
        number: index + 1,
        start,
        end: end == null || start == null ? end : Math.max(start, end),
        pointIndex: first,
      },
    ];
  });
}

/** Bound SVG work for dense sessions; navigation still uses every native Turn. */
export function replayTurnMarks(bands: ReplayTurnBand[], start: number, end: number) {
  const visible = bands.filter(
    (b): b is ReplayTurnBand & { start: number; end: number } =>
      b.start != null && b.end != null && b.end >= start && b.start <= end,
  );
  if (visible.length <= 240) return visible.map((band) => ({ band, count: 1, start: band.start, end: band.end }));
  const groups = new Map<number, { band: ReplayTurnBand; count: number; start: number; end: number }>();
  for (const band of visible) {
    const bucket = Math.floor(((Math.max(start, band.start) - start) / Math.max(1, end - start)) * 150);
    const previous = groups.get(bucket);
    if (previous) {
      previous.count++;
      previous.end = Math.max(previous.end, band.end);
    } else groups.set(bucket, { band, count: 1, start: band.start, end: band.end });
  }
  return [...groups.values()];
}

export function replayLaneMarks(
  entries: TraceMoment[],
  axis: "time" | "step",
  start: number,
  end: number,
  stepIndex: Map<string, number>,
) {
  const marks = entries.flatMap((entry) => {
    const a = axis === "time" ? entry.start : stepIndex.get(`${entry.id}:${entry.kind === "failure"}`);
    const b = axis === "time" ? entry.end : stepIndex.get(`${entry.id}:true`);
    return a == null ? [] : [{ entry, start: a, end: Math.max(a, b ?? a), count: 1 }];
  });
  if (marks.length <= 240) return marks;
  const groups = new Map<number, (typeof marks)[number]>();
  const width = Math.max(1, end - start) / 150;
  for (const mark of marks) {
    const bucket = Math.floor((mark.start - start) / width);
    const previous = groups.get(bucket);
    if (previous) {
      previous.count++;
      if (mark.start < previous.start) {
        previous.entry = mark.entry;
        previous.start = mark.start;
      }
    } else groups.set(bucket, { ...mark, end: mark.start + width });
  }
  return [...groups.values()].map((mark) => ({ ...mark, end: mark.start + width }));
}

export async function loadResourceReplay(
  sessionId: string,
  turnId: string | null,
  signal: AbortSignal,
  revision?: string,
): Promise<TraceExplorer> {
  const data = await traceApi.resources(sessionId, turnId);
  signal.throwIfAborted();
  if (revision != null && data.revision !== revision) throw new Error("日志版本已变化，请刷新分析后重试。");
  return data.replay;
}

export function replayPoints(entries: TraceMoment[], axis: "time" | "step"): ResourceReplayPoint[] {
  const points = entries.flatMap((moment) => {
    const start: ResourceReplayPoint = {
      line: moment.line,
      time: moment.start,
      label: moment.label,
      result: false,
      moment,
    };
    const result =
      moment.kind === "tool" && moment.resultLine != null
        ? [{ line: moment.resultLine, time: moment.end, label: `${moment.label} · 结果`, result: true, moment }]
        : [];
    return [start, ...result];
  });
  return points
    .filter((p) => axis === "step" || p.time != null)
    .sort((a, b) =>
      axis === "step" ? a.line - b.line || Number(a.result) - Number(b.result) : a.time! - b.time! || a.line - b.line,
    );
}

/** No final outcome is visible before the recorded result. Unknown timestamps stay unknown. */
export function resourcesAtCursor(
  resources: TraceResource[],
  cursor: ResourceReplayCursor,
  entries: TraceMoment[],
): TraceResource[] {
  if (!cursor) return resources;
  const byLine = new Map(entries.filter((e) => e.kind === "tool").map((e) => [e.line, e]));
  return resources.map((resource) => {
    const touches = resource.touches
      .filter((t) =>
        cursor.axis === "step"
          ? t.line <= cursor.value
          : t.start != null &&
            (t.start < cursor.value || (t.start === cursor.value && (cursor.line == null || t.line <= cursor.line))),
      )
      .map((t) => {
        const resultLine = byLine.get(t.line)?.resultLine;
        const complete =
          cursor.axis === "step"
            ? resultLine != null && resultLine <= cursor.value
            : t.end != null &&
              (t.end < cursor.value ||
                (t.end === cursor.value && (cursor.line == null || (resultLine != null && resultLine <= cursor.line))));
        return { ...t, status: complete ? t.status : "running" };
      });
    return { ...resource, calls: touches.length, touches };
  });
}

export function replayPointAt(points: ResourceReplayPoint[], value: number, axis: "time" | "step") {
  if (axis === "step") return points[Math.max(0, Math.min(points.length - 1, Math.floor(value)))];
  let low = 0,
    high = points.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (points[mid].time! <= value) low = mid + 1;
    else high = mid;
  }
  return points[Math.max(0, low - 1)];
}
