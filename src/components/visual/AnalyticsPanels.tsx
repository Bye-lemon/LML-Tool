import { useEffect, useMemo, useRef } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type {
  AxisProjections,
  ChannelStats,
  HueHist,
  ImageStatsSummary,
  NoiseEstimate,
  PaletteSwatch,
} from "@/lib/image-analytics";

const axisTick = { fill: "hsl(var(--muted-foreground))", fontSize: 11 };
const axisStroke = "hsl(var(--border))";
const gridStroke = "hsl(var(--border))";

function fmt(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

function pct(n: number): string {
  return `${(n * 100).toFixed(2)}%`;
}

function StatsColumn({ title, s }: { title: string; s: ChannelStats }) {
  return (
    <div className="flex flex-col gap-1 text-xs tabular-nums">
      <p className="text-foreground font-medium">{title}</p>
      <Meta label="均值" value={fmt(s.mean)} />
      <Meta label="标准差" value={fmt(s.std)} />
      <Meta label="中位" value={String(s.median)} />
      <Meta label="P5 / P95" value={`${s.p5} / ${s.p95}`} />
      <Meta label="范围" value={`${s.min}–${s.max} (Δ${s.dynamicRange})`} />
      <Meta label="欠曝" value={pct(s.underExpRatio)} />
      <Meta label="过曝" value={pct(s.overExpRatio)} />
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}

export function StatsSummaryPanel({ stats }: { stats: ImageStatsSummary | null }) {
  if (!stats) {
    return <p className="text-muted-foreground text-sm">加载图片后显示统计摘要</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs tabular-nums">
        灰度熵 {fmt(stats.entropyGray)} bit · 动态范围 {stats.gray.dynamicRange}
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatsColumn title="Gray" s={stats.gray} />
        <StatsColumn title="R" s={stats.r} />
        <StatsColumn title="G" s={stats.g} />
        <StatsColumn title="B" s={stats.b} />
      </div>
    </div>
  );
}

function seriesFromFloat(arr: Float32Array, maxPoints = 320): { index: number; value: number }[] {
  const step = Math.max(1, Math.ceil(arr.length / maxPoints));
  const out: { index: number; value: number }[] = [];
  for (let i = 0; i < arr.length; i += step) {
    out.push({ index: i, value: Math.round(arr[i]! * 100) / 100 });
  }
  return out;
}

export function ProjectionCharts({ projections }: { projections: AxisProjections | null }) {
  const hData = useMemo(() => (projections ? seriesFromFloat(projections.horizontal) : []), [projections]);
  const vData = useMemo(() => (projections ? seriesFromFloat(projections.vertical) : []), [projections]);
  if (!projections) {
    return <p className="text-muted-foreground text-sm">加载图片后显示投影曲线</p>;
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartBlock title="水平投影（行均值）" data={hData} xLabel="行" />
      <ChartBlock title="垂直投影（列均值）" data={vData} xLabel="列" />
    </div>
  );
}

function ChartBlock({
  title,
  data,
  xLabel,
}: {
  title: string;
  data: { index: number; value: number }[];
  xLabel: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-muted-foreground text-xs">{title}</p>
      <ResponsiveContainer width="100%" height={180}>
        <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="index" tick={axisTick} stroke={axisStroke} tickLine={false} />
          <YAxis
            domain={[0, 255]}
            tick={axisTick}
            stroke={axisStroke}
            tickLine={false}
            width={36}
            label={{
              value: "灰度",
              angle: -90,
              position: "insideLeft",
              fill: "hsl(var(--muted-foreground))",
              fontSize: 10,
            }}
          />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              return (
                <div className="border-border/60 bg-popover rounded-md border px-2 py-1 text-xs shadow-sm">
                  {xLabel} {label}: {payload[0]?.value}
                </div>
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="hsl(var(--foreground))"
            fill="hsl(var(--foreground))"
            fillOpacity={0.12}
            strokeWidth={1.25}
            isAnimationActive={false}
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RoiHistChart({ bins }: { bins: Uint32Array | null }) {
  const data = useMemo(() => {
    if (!bins) return [];
    return Array.from({ length: 256 }, (_, bin) => ({ bin, count: bins[bin]! }));
  }, [bins]);
  if (!bins) {
    return <p className="text-muted-foreground text-sm">调整 ROI 后显示区域内直方图</p>;
  }
  return (
    <ResponsiveContainer width="100%" height={200}>
      <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="bin"
          type="number"
          domain={[0, 255]}
          ticks={[0, 64, 128, 192, 255]}
          tick={axisTick}
          stroke={axisStroke}
          tickLine={false}
        />
        <YAxis
          tick={axisTick}
          stroke={axisStroke}
          tickLine={false}
          width={48}
          tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))}
          label={{
            value: "计数",
            angle: -90,
            position: "insideLeft",
            fill: "hsl(var(--muted-foreground))",
            fontSize: 10,
          }}
        />
        <Tooltip />
        <Area
          type="monotone"
          dataKey="count"
          stroke="hsl(var(--primary))"
          fill="hsl(var(--primary))"
          fillOpacity={0.25}
          strokeWidth={1.5}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function HueHistChart({ hue }: { hue: HueHist | null }) {
  const data = useMemo(() => {
    if (!hue) return [];
    return Array.from({ length: 180 }, (_, h) => ({
      h,
      weight: Math.round(hue.bins[h]! * 10000) / 10000,
    }));
  }, [hue]);
  if (!hue) return <p className="text-muted-foreground text-sm">加载图片后显示色相分布</p>;
  return (
    <ResponsiveContainer width="100%" height={180}>
      <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="h"
          type="number"
          domain={[0, 179]}
          ticks={[0, 45, 90, 135, 179]}
          tick={axisTick}
          stroke={axisStroke}
          tickLine={false}
          label={{
            value: "H (OpenCV 0–179)",
            position: "insideBottomRight",
            offset: -2,
            fill: "hsl(var(--muted-foreground))",
            fontSize: 10,
          }}
        />
        <YAxis
          tick={axisTick}
          stroke={axisStroke}
          tickLine={false}
          width={44}
          label={{
            value: "占比",
            angle: -90,
            position: "insideLeft",
            fill: "hsl(var(--muted-foreground))",
            fontSize: 10,
          }}
        />
        <Tooltip />
        <Area
          type="monotone"
          dataKey="weight"
          stroke="hsl(var(--primary))"
          fill="hsl(var(--primary))"
          fillOpacity={0.3}
          strokeWidth={1.25}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function PaletteRow({ palette, loaded = false }: { palette: PaletteSwatch[]; loaded?: boolean }) {
  if (!palette.length) {
    return <p className="text-muted-foreground text-sm">{loaded ? "无主色" : "加载图片后显示主色"}</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {palette.map((sw, i) => (
        <div key={i} className="flex flex-col items-center gap-1">
          <div
            className="border-border/60 h-10 w-10 rounded-md border shadow-sm"
            style={{ background: `rgb(${sw.r},${sw.g},${sw.b})` }}
            title={`rgb(${sw.r},${sw.g},${sw.b})`}
          />
          <span className="text-muted-foreground text-[10px] tabular-nums">{pct(sw.weight)}</span>
        </div>
      ))}
    </div>
  );
}

export function ImageDataThumb({
  image,
  label,
  className,
}: {
  image: ImageData | null;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !image) return;
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")?.putImageData(image, 0, 0);
  }, [image]);
  if (!image) {
    return <p className="text-muted-foreground text-sm">{label}</p>;
  }
  return (
    <div className={className}>
      <canvas
        ref={ref}
        className="border-border/60 max-h-56 max-w-full rounded-md border"
        aria-label={label.replace(/^加载图片后显示/, "").trim() || label}
      />
    </div>
  );
}

export function QualityMetrics({ noise, lapVar }: { noise: NoiseEstimate | null; lapVar: number | null }) {
  if (!noise && lapVar == null) {
    return <p className="text-muted-foreground text-sm">加载图片后显示质量指标</p>;
  }
  return (
    <div className="grid gap-2 text-xs tabular-nums sm:grid-cols-2">
      {noise ? (
        <>
          <Meta label="平坦区方差" value={fmt(noise.flatVariance, 3)} />
          <Meta label="SNR 近似" value={fmt(noise.snrApprox, 2)} />
          <Meta label="平坦块数" value={String(noise.patchCount)} />
        </>
      ) : null}
      {lapVar != null ? <Meta label="Laplacian 方差" value={fmt(lapVar, 2)} /> : null}
    </div>
  );
}
