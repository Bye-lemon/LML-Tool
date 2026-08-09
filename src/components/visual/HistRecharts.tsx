import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ChannelHist, ImageHistograms } from "@/lib/image-hist";

type HistPoint = { bin: number; count: number };

function channelToPoints(hist: ChannelHist): HistPoint[] {
  return Array.from({ length: 256 }, (_, bin) => ({ bin, count: hist.bins[bin]! }));
}

type OverlayPoint = { bin: number; r: number; g: number; b: number; gray: number };

function overlayData(hists: ImageHistograms): OverlayPoint[] {
  return Array.from({ length: 256 }, (_, bin) => ({
    bin,
    r: hists.r.bins[bin]!,
    g: hists.g.bins[bin]!,
    b: hists.b.bins[bin]!,
    gray: hists.gray.bins[bin]!,
  }));
}

const axisTick = { fill: "hsl(var(--muted-foreground))", fontSize: 11 };
const axisStroke = "hsl(var(--border))";
const gridStroke = "hsl(var(--border))";

const CHANNEL_COLORS = {
  r: "hsl(var(--destructive))",
  g: "hsl(var(--success))",
  b: "hsl(var(--primary))",
  gray: "hsl(var(--muted-foreground))",
} as const;

function HistTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="border-border/60 bg-popover text-popover-foreground rounded-md border px-2.5 py-1.5 text-xs shadow-sm">
      <p className="text-muted-foreground mb-1 tabular-nums">强度 {label}</p>
      {payload.map((entry) => (
        <p key={entry.name} className="tabular-nums" style={{ color: entry.color }}>
          {entry.name}: {entry.value.toLocaleString()}
        </p>
      ))}
    </div>
  );
}

function SingleChannelChart({
  data,
  color,
  name,
  height = 160,
}: {
  data: HistPoint[];
  color: string;
  name: string;
  height?: number;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-muted-foreground text-xs">{name}</p>
      <ResponsiveContainer width="100%" height={height}>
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
            label={{
              value: "0–255",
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
          <Tooltip content={<HistTooltip />} />
          <Area
            type="monotone"
            dataKey="count"
            stroke={color}
            fill={color}
            fillOpacity={0.25}
            strokeWidth={1.5}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function OverlayRgbChart({ data }: { data: OverlayPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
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
          label={{
            value: "0–255",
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
        <Tooltip content={<HistTooltip />} />
        <Legend
          wrapperStyle={{ fontSize: 11, color: "hsl(var(--muted-foreground))" }}
          formatter={(value) => <span className="text-muted-foreground">{value}</span>}
        />
        <Area
          type="monotone"
          dataKey="r"
          name="R"
          stroke={CHANNEL_COLORS.r}
          fill={CHANNEL_COLORS.r}
          fillOpacity={0.2}
          strokeWidth={1.5}
          isAnimationActive={false}
        />
        <Area
          type="monotone"
          dataKey="g"
          name="G"
          stroke={CHANNEL_COLORS.g}
          fill={CHANNEL_COLORS.g}
          fillOpacity={0.2}
          strokeWidth={1.5}
          isAnimationActive={false}
        />
        <Area
          type="monotone"
          dataKey="b"
          name="B"
          stroke={CHANNEL_COLORS.b}
          fill={CHANNEL_COLORS.b}
          fillOpacity={0.2}
          strokeWidth={1.5}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function HistRecharts({ hists }: { hists: ImageHistograms | null }) {
  const overlay = useMemo(() => (hists ? overlayData(hists) : []), [hists]);
  const grayPoints = useMemo(() => (hists ? channelToPoints(hists.gray) : []), [hists]);
  const rPoints = useMemo(() => (hists ? channelToPoints(hists.r) : []), [hists]);
  const gPoints = useMemo(() => (hists ? channelToPoints(hists.g) : []), [hists]);
  const bPoints = useMemo(() => (hists ? channelToPoints(hists.b) : []), [hists]);

  if (!hists) {
    return <p className="text-muted-foreground text-sm">加载图片后显示通道分布</p>;
  }

  if (hists.grayscaleOnly) {
    return <SingleChannelChart data={grayPoints} color={CHANNEL_COLORS.gray} name="灰度" height={220} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground mb-2 text-xs">RGB 叠加</p>
        <OverlayRgbChart data={overlay} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SingleChannelChart data={rPoints} color={CHANNEL_COLORS.r} name="R" />
        <SingleChannelChart data={gPoints} color={CHANNEL_COLORS.g} name="G" />
        <SingleChannelChart data={bPoints} color={CHANNEL_COLORS.b} name="B" />
        <SingleChannelChart data={grayPoints} color={CHANNEL_COLORS.gray} name="灰度" />
      </div>
    </div>
  );
}

export function ProfileLineChart({ samples }: { samples: number[] }) {
  const data = useMemo(() => samples.map((intensity, index) => ({ index, intensity })), [samples]);

  if (samples.length === 0) {
    return <p className="text-muted-foreground text-sm">暂无采样数据</p>;
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="index"
          type="number"
          domain={[0, Math.max(0, samples.length - 1)]}
          tick={axisTick}
          stroke={axisStroke}
          tickLine={false}
          label={{
            value: "采样序号",
            position: "insideBottomRight",
            offset: -2,
            fill: "hsl(var(--muted-foreground))",
            fontSize: 10,
          }}
        />
        <YAxis
          domain={[0, 255]}
          ticks={[0, 64, 128, 192, 255]}
          tick={axisTick}
          stroke={axisStroke}
          tickLine={false}
          width={40}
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
              <div className="border-border/60 bg-popover text-popover-foreground rounded-md border px-2.5 py-1.5 text-xs shadow-sm">
                <p className="tabular-nums">序号 {label}</p>
                <p className="tabular-nums">灰度 {payload[0]?.value}</p>
              </div>
            );
          }}
        />
        <Area
          type="monotone"
          dataKey="intensity"
          stroke="hsl(var(--foreground))"
          fill="hsl(var(--foreground))"
          fillOpacity={0.12}
          strokeWidth={1.5}
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
