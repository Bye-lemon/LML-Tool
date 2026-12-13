import { useMemo } from "react";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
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

const CHANNEL_COLORS = {
  r: "var(--destructive)",
  g: "var(--success)",
  b: "var(--primary)",
  gray: "var(--muted-foreground)",
} as const;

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
      <CartesianChart
        data={data}
        formatLabel={(value) => `强度 ${value}`}
        x={{
          key: "bin",
          numeric: true,
          domain: [0, 255],
          label: "0–255",
          ticks: [0, 64, 128, 192, 255],
        }}
        y={{
          format: (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)),
          label: "计数",
        }}
        series={[
          {
            key: "count",
            label: name,
            kind: "area",
            color: color,
            curve: "monotone",
            width: 1.5,
            fill: color,
            fillOpacity: 0.25,
          },
        ]}
        references={[]}
        height={height}
      />
    </div>
  );
}

function OverlayRgbChart({ data }: { data: OverlayPoint[] }) {
  return (
    <CartesianChart
      data={data}
      formatLabel={(value) => `强度 ${value}`}
      x={{
        key: "bin",
        numeric: true,
        domain: [0, 255],
        label: "0–255",
        ticks: [0, 64, 128, 192, 255],
      }}
      y={{
        format: (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)),
        label: "计数",
      }}
      series={[
        {
          key: "r",
          label: "R",
          kind: "area",
          color: CHANNEL_COLORS.r,
          curve: "monotone",
          width: 1.5,
          fill: CHANNEL_COLORS.r,
          fillOpacity: 0.2,
        },
        {
          key: "g",
          label: "G",
          kind: "area",
          color: CHANNEL_COLORS.g,
          curve: "monotone",
          width: 1.5,
          dash: "6 3",
          fill: CHANNEL_COLORS.g,
          fillOpacity: 0.2,
        },
        {
          key: "b",
          label: "B",
          kind: "area",
          color: CHANNEL_COLORS.b,
          curve: "monotone",
          width: 1.5,
          dash: "2 3",
          fill: CHANNEL_COLORS.b,
          fillOpacity: 0.2,
        },
      ]}
      references={[]}
      legend={true}
      height={220}
    />
  );
}

export function HistogramCharts({ hists }: { hists: ImageHistograms | null }) {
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
      <div className="responsive-panels">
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
    return (
      <EmptyState
        className="py-6"
        illustration={<DrawerArt className="w-[160px]" />}
        title={STATE_COPY.empty.title}
        description="在预览图上拖拽或点击两点，采样结果会显示在这里。"
        quote={STATE_COPY.empty.quote}
        quoteBy={STATE_COPY.empty.quoteBy}
      />
    );
  }

  return (
    <CartesianChart
      data={data}
      formatLabel={(value) => `采样序号 ${value}`}
      x={{
        key: "index",
        numeric: true,
        domain: [0, Math.max(0, samples.length - 1)],
        label: "采样序号",
      }}
      y={{
        domain: [0, 255],
        label: "灰度",
        ticks: [0, 64, 128, 192, 255],
      }}
      series={[
        {
          key: "intensity",
          label: "灰度",
          kind: "area",
          color: "var(--foreground)",
          curve: "monotone",
          width: 1.5,
          fill: "var(--foreground)",
          fillOpacity: 0.12,
        },
      ]}
      references={[]}
      height={220}
    />
  );
}
