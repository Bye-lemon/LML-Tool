import { Slider } from "@/components/ui/slider";
import { useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { RegexNfa } from "@/lib/nlp-regex-nfa";

export function RegexStateGraph({
  nfa,
  error,
  onSelect,
}: {
  nfa: RegexNfa | null;
  error: string | null;
  onSelect: (start: number, end: number) => void;
}) {
  const id = useId().replaceAll(":", ""),
    container = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1),
    [selected, setSelected] = useState<number | null>(null);
  const layout = useMemo(() => {
    if (!nfa) return null;
    const levels = new Map<number, number>([[nfa.start, 0]]),
      queue = [nfa.start];
    for (let i = 0; i < queue.length; i++)
      for (const edge of nfa.edges.filter((edge) => edge.from === queue[i]))
        if (!levels.has(edge.to)) {
          levels.set(edge.to, levels.get(queue[i])! + 1);
          queue.push(edge.to);
        }
    const counts = new Map<number, number>();
    const points = Array.from({ length: nfa.states }, (_, state) => {
      const level = levels.get(state) ?? 0,
        row = counts.get(level) ?? 0;
      counts.set(level, row + 1);
      return { x: 70 + level * 145, y: 100 + row * 115 };
    });
    const labels: { x: number; y: number; originalY: number }[] = [];
    for (const edge of nfa.edges) {
      const a = points[edge.from],
        b = points[edge.to];
      const x = (a.x + b.x) / 2,
        originalY = b.x > a.x ? (a.y + b.y) / 2 - 9 : Math.min(a.y, b.y) - 58;
      let y = originalY;
      for (let lane = 0; lane < 512; lane++) {
        y = originalY + lane * 22;
        if (
          y >= 20 &&
          !labels.some((p) => Math.abs(p.x - x) < 78 && Math.abs(p.y - y) < 21) &&
          !points.some((p) => Math.abs(p.x - x) < 64 && Math.abs(p.y - y) < 40)
        )
          break;
      }
      labels.push({ x, y, originalY });
    }
    return {
      points,
      labels,
      width: Math.max(640, ...points.map((p) => p.x + 90)),
      height: Math.max(280, ...points.map((p) => p.y + 100), ...labels.map((p) => p.y + 40)),
    };
  }, [nfa]);
  if (error)
    return (
      <Alert>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!nfa || !layout) return null;
  const choose = (index: number) => {
    setSelected(index);
    onSelect(nfa.edges[index].start, nfa.edges[index].end);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">
          {nfa.states} 个状态 · {nfa.edges.length} 条转移 · flags: {nfa.flags || "无"}
        </span>
        <HelpTooltip label="状态机表示范围">
          Thompson ε-NFA；虚线 ε 不消费字符，双圈为接受状态，边界断言检查当前位置。展示可达结构，不模拟 JavaScript
          回溯顺序、捕获值或整串搜索。
        </HelpTooltip>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setZoom(Math.max(0.15, Math.min(1, ((container.current?.clientWidth ?? 900) - 20) / layout.width)))
          }
        >
          适应宽度
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>
          100%
        </Button>
        <div className="flex min-w-40 items-center gap-2 text-xs">
          缩放
          <Slider
            aria-label="状态图缩放"
            min={0.15}
            max={1.5}
            step={0.05}
            value={[zoom]}
            onValueChange={(e) => setZoom(Number(e[0]))}
          />
        </div>
      </div>
      <div ref={container} className="bg-muted/10 max-h-[50dvh] overflow-auto rounded-lg border p-2">
        <svg
          role="img"
          aria-label="正则 NFA 状态图"
          width={layout.width * zoom}
          height={layout.height * zoom}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="text-foreground"
        >
          <defs>
            <marker id={id} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7" fill="currentColor" />
            </marker>
          </defs>
          <path
            d={`M15 ${layout.points[nfa.start].y} H${layout.points[nfa.start].x - 24}`}
            stroke="currentColor"
            markerEnd={`url(#${id})`}
          />
          {nfa.edges.map((edge, i) => {
            const a = layout.points[edge.from],
              b = layout.points[edge.to],
              forward = b.x > a.x;
            const path = forward
              ? `M${a.x + 24},${a.y} C${a.x + 80},${a.y} ${b.x - 80},${b.y} ${b.x - 26},${b.y}`
              : `M${a.x},${a.y - 24} C${a.x},${Math.min(a.y, b.y) - 70} ${b.x},${Math.min(a.y, b.y) - 70} ${b.x},${b.y - 26}`;
            const { x, y, originalY } = layout.labels[i];
            return (
              <g
                key={i}
                role="button"
                tabIndex={0}
                aria-pressed={selected === i}
                aria-label={`转移 q${edge.from} 到 q${edge.to}：${edge.label}`}
                className="fluent-svg-control cursor-pointer"
                onClick={() => choose(i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    choose(i);
                  }
                }}
              >
                <title>
                  {edge.label} · [{edge.start}, {edge.end})
                </title>
                <path
                  d={path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={selected === i ? 3 : 1.2}
                  strokeDasharray={edge.kind === "epsilon" ? "5 4" : undefined}
                  opacity={selected === null || selected === i ? 1 : 0.35}
                  markerEnd={`url(#${id})`}
                />
                {y !== originalY && (
                  <path
                    d={`M${x} ${originalY} L${x} ${y - 14}`}
                    stroke="currentColor"
                    strokeOpacity="0.3"
                    strokeDasharray="2 3"
                  />
                )}
                <rect x={x - 36} y={y - 13} width="72" height="18" rx="3" className="fill-background" />
                <text x={x} y={y} textAnchor="middle" fill="currentColor" fontSize="12" fontFamily="monospace">
                  {edge.label.length > 10 ? edge.label.slice(0, 9) + "…" : edge.label}
                </text>
              </g>
            );
          })}
          {layout.points.map((point, state) => (
            <g key={state}>
              <circle
                cx={point.x}
                cy={point.y}
                r="23"
                className="fill-background"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              {state === nfa.accept && <circle cx={point.x} cy={point.y} r="18" fill="none" stroke="currentColor" />}
              <text
                x={point.x}
                y={point.y + 4}
                textAnchor="middle"
                fill="currentColor"
                fontSize="12"
                fontFamily="monospace"
              >
                q{state}
              </text>
            </g>
          ))}
        </svg>
      </div>
      {selected !== null && nfa.edges[selected] && (
        <p className="text-muted-foreground font-mono text-xs break-all">
          q{nfa.edges[selected].from} → q{nfa.edges[selected].to} · {nfa.edges[selected].label} · 表达式 [
          {nfa.edges[selected].start}, {nfa.edges[selected].end})
        </p>
      )}
    </div>
  );
}
