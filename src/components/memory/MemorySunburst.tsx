import { groupDigits } from "@/lib/model-memory-params";

export interface CompositionSlice {
  key: string;
  label: string;
  value: number;
  percent: number;
}

const SEGMENT_TINTS = [
  "var(--chart-1)",
  "color-mix(in srgb, var(--chart-1) 72%, var(--card))",
  "color-mix(in srgb, var(--chart-1) 44%, var(--card))",
];

export const segmentTint = (index: number) => SEGMENT_TINTS[index % SEGMENT_TINTS.length];

const TAU = Math.PI * 2;

function ringPath(inner: number, outer: number, from: number, to: number): string {
  const point = (radius: number, angle: number) => [110 + radius * Math.cos(angle), 110 + radius * Math.sin(angle)];
  const [x0, y0] = point(outer, from);
  const [x1, y1] = point(outer, to);
  const [x2, y2] = point(inner, to);
  const [x3, y3] = point(inner, from);
  const large = to - from > Math.PI ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${outer} ${outer} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}A${inner} ${inner} 0 ${large} 0 ${x3.toFixed(2)} ${y3.toFixed(2)}Z`;
}

/**
 * One-ring donut of the per-GPU composition. Slices are buttons so the table
 * and the chart stay the same selection; the remaining slices dim instead of
 * recolouring, so the chart keeps one hue family.
 */
export function MemorySunburst({
  slices,
  total,
  selected,
  onSelect,
  label,
}: {
  slices: CompositionSlice[];
  total: number;
  selected: string | null;
  onSelect: (key: string) => void;
  label: string;
}) {
  const spans = slices.map((slice) => (total > 0 ? (slice.value / total) * TAU : 0));
  const arcs = slices.map((slice, index) => {
    const offset = spans.slice(0, index).reduce((sum, span) => sum + span, 0);
    const from = -Math.PI / 2 + offset + 0.014;
    const to = -Math.PI / 2 + offset + spans[index] - 0.014;
    const dimmed = selected !== null && selected !== slice.key;
    const mid = (from + to) / 2;
    const labelRadius = 84;
    return {
      ...slice,
      index,
      from,
      to,
      dimmed,
      lx: 110 + labelRadius * Math.cos(mid),
      ly: 110 + labelRadius * Math.sin(mid),
      showLabel: spans[index] > 0.42,
    };
  });

  return (
    <svg width={220} height={220} viewBox="0 0 220 220" role="img" aria-label={label} className="shrink-0">
      <circle cx={110} cy={110} r={84} fill="none" stroke="var(--muted)" strokeWidth={32} />
      {arcs.map((arc) => (
        <g key={arc.key} opacity={arc.dimmed ? 0.28 : 1}>
          <path
            d={ringPath(68, 100, arc.from, arc.to)}
            fill={segmentTint(arc.index)}
            stroke="var(--card)"
            strokeWidth={2.5}
            className="fluent-svg-control cursor-pointer"
            role="button"
            tabIndex={0}
            aria-pressed={selected === arc.key}
            aria-label={`${arc.label} ${groupDigits(Math.round(arc.percent))}%`}
            onClick={() => onSelect(arc.key)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(arc.key);
              }
            }}
          />
          {arc.showLabel && (
            <text
              x={arc.lx}
              y={arc.ly + 4}
              textAnchor="middle"
              fontSize={11}
              fontWeight={600}
              fill={arc.index === 0 ? "var(--primary-foreground)" : "var(--foreground)"}
              className="pointer-events-none font-mono"
            >
              {Math.round(arc.percent)}%
            </text>
          )}
        </g>
      ))}
      <text
        x={110}
        y={106}
        textAnchor="middle"
        fontSize={21}
        fontWeight={600}
        fill="var(--foreground)"
        className="tabular-nums"
      >
        {(total / 1024 ** 3).toFixed(2)}
      </text>
      <text x={110} y={122} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">
        GiB · 单卡
      </text>
    </svg>
  );
}
