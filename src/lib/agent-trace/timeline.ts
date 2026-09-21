import type { TraceMoment, TraceTimeBucket } from "@/lib/generated/ipc-types";

export interface TraceFocus {
  start: number;
  end: number;
  line: number | null;
  nonce: number;
}
export interface TraceWindow {
  start: number;
  end: number;
}
export const traceColor: Record<string, string> = {
  shell: "var(--chart-1)",
  read: "var(--chart-2)",
  write: "var(--chart-3)",
  search: "var(--chart-4)",
  web: "var(--chart-5)",
  mcp: "var(--chart-5)",
  agent: "var(--chart-3)",
  other: "var(--muted-foreground)",
};
export function fitWindow(start: number, end: number, bounds: TraceWindow): TraceWindow {
  const span = Math.min(Math.max(1, end - start), Math.max(1, bounds.end - bounds.start));
  const first = Math.max(bounds.start, Math.min(bounds.end - span, start));
  return { start: Math.round(first), end: Math.round(first + span) };
}
export function focusWindow(focus: TraceFocus, bounds: TraceWindow): TraceWindow {
  const width = Math.max(1000, focus.end - focus.start);
  return fitWindow(focus.start - width * 0.5, focus.end + width * 0.5, bounds);
}
export function packLanes(entries: TraceMoment[]) {
  const groups = new Map<string, { end: number; entries: TraceMoment[] }[]>();
  for (const entry of entries
    .filter((e) => e.kind === "tool" && e.start != null)
    .sort((a, b) => a.start! - b.start! || a.line - b.line)) {
    const category = entry.category || "other";
    const lanes = groups.get(category) ?? [];
    const lane = lanes.find((l) => l.end <= entry.start!);
    const end = Math.max(entry.start! + 1, entry.end ?? entry.start!);
    if (lane) {
      lane.end = end;
      lane.entries.push(entry);
    } else lanes.push({ end, entries: [entry] });
    groups.set(category, lanes);
  }
  return [...groups].flatMap(([category, lanes]) =>
    lanes.map((lane, index) => ({ category, index, entries: lane.entries })),
  );
}
export function bucketAt(buckets: TraceTimeBucket[], timestamp: number) {
  return buckets.find(
    (b, i) => timestamp >= b.start && (timestamp < b.end || (i === buckets.length - 1 && timestamp <= b.end)),
  );
}
export function neighboringEntries(entries: TraceMoment[], timestamp: number, max = 12) {
  return entries
    .filter((e) => e.start != null)
    .map((e) => ({
      e,
      distance:
        timestamp < e.start!
          ? e.start! - timestamp
          : timestamp > (e.end ?? e.start!)
            ? timestamp - (e.end ?? e.start!)
            : 0,
    }))
    .sort((a, b) => a.distance - b.distance || a.e.line - b.e.line)
    .slice(0, max)
    .map((v) => v.e);
}
