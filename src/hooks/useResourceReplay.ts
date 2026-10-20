import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TraceResources } from "@/lib/generated/ipc-types";
import {
  loadResourceReplay,
  replayPointAt,
  replayPoints,
  type ResourceReplayCursor,
} from "@/lib/agent-trace/resource-replay";

export function useResourceReplay(
  sessionId: string,
  turnId: string | null,
  revision: string,
  enabled: boolean,
  active = true,
  snapshot?: TraceResources,
) {
  const query = useQuery({
    queryKey: ["agent-trace", "resource-replay", sessionId, turnId, revision],
    queryFn: ({ signal }) => {
      if (!snapshot) return loadResourceReplay(sessionId, turnId, signal, revision);
      if (snapshot.revision !== revision) throw new Error("日志版本已变化，请刷新分析后重试。");
      return snapshot.replay;
    },
    enabled: enabled && active,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [axis, setAxis] = useState<"time" | "step">("time");
  const [position, setPosition] = useState<number | null>(null);
  const [pointKey, setPointKey] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  if (!active && playing) setPlaying(false);
  const [speed, setSpeed] = useState(16);
  const [sourceRevision, setSourceRevision] = useState(revision);
  if (sourceRevision !== revision) {
    setSourceRevision(revision);
    setPlaying(false);
    setPosition(null);
    setPointKey(null);
  }
  const points = useMemo(() => replayPoints(query.data?.entries ?? [], axis), [query.data, axis]);
  const start = axis === "step" ? 0 : (points[0]?.time ?? 0);
  const end = axis === "step" ? Math.max(0, points.length - 1) : (points.at(-1)?.time ?? start);
  const value = position == null ? end : Math.max(start, Math.min(end, position));
  const current = points.find((p) => `${p.moment.id}:${p.result}` === pointKey) ?? replayPointAt(points, value, axis);
  const cursor: ResourceReplayCursor =
    position == null
      ? null
      : {
          axis,
          value: axis === "step" ? (current?.line ?? 0) : value,
          ...(pointKey && axis === "time" ? { line: current?.line } : {}),
        };
  useEffect(() => {
    if (!playing || !active) return;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now(),
        elapsed = now - previous;
      previous = now;
      setPosition((p) => Math.min(end, (p ?? start) + (elapsed * speed) / (axis === "step" ? 350 : 1)));
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, active, start, end, speed, axis]);
  if (playing && position != null && value >= end) setPlaying(false);
  function seek(next: number) {
    setPointKey(null);
    setPlaying(false);
    setPosition(Math.max(start, Math.min(end, next)));
  }
  function toggle() {
    setPointKey(null);
    if (playing) setPlaying(false);
    else {
      if (position == null || value >= end) setPosition(start);
      setPlaying(true);
    }
  }
  function changeAxis(next: "time" | "step") {
    const nextPoints = replayPoints(query.data?.entries ?? [], next);
    setPlaying(false);
    if (position != null) {
      let index = nextPoints.findIndex((p) => p.moment.id === current?.moment.id && p.result === current?.result);
      if (index < 0) {
        index = 0;
        nextPoints.forEach((p, i) => {
          if (p.line <= (current?.line ?? 0) && p.line >= nextPoints[index].line) index = i;
        });
      }
      setPosition(next === "step" ? index : (nextPoints[index]?.time ?? 0));
    }
    setAxis(next);
  }
  function step(direction: number) {
    let index = position == null ? (direction > 0 ? -1 : points.length) : current ? points.indexOf(current) : 0;
    index = Math.max(0, Math.min(points.length - 1, index + direction));
    const point = points[index];
    if (point) seekPoint(index);
  }
  function seekPoint(index: number) {
    const point = points[index];
    if (!point) return;
    seek(axis === "step" ? index : point.time!);
    setPointKey(`${point.moment.id}:${point.result}`);
  }
  function all() {
    setPointKey(null);
    setPlaying(false);
    setPosition(null);
  }
  function pause() {
    setPlaying(false);
  }
  return {
    query,
    axis,
    changeAxis,
    points,
    start,
    end,
    value,
    current,
    cursor,
    playing: playing && active,
    speed,
    setSpeed,
    seek,
    seekPoint,
    toggle,
    step,
    all,
    pause,
  };
}
