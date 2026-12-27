import { useMemo } from "react";
import { barX, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { pie, polar, radialArc } from "@tanstack/charts/polar";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { crosshair } from "@tanstack/charts/crosshair";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCount, languageDistribution, percentage } from "@/lib/code-stats";
import type { CodeStatsReport } from "@/types/code-stats";
import "./tanstack-code-stats.css";

const theme = {
  foreground: "var(--foreground)",
  muted: "var(--muted-foreground)",
  grid: "var(--border)",
  background: "transparent",
};
const composition = [
  { key: "code", label: "代码", color: "var(--primary)" },
  { key: "comments", label: "注释", color: "var(--muted-foreground)" },
  { key: "blanks", label: "空白", color: "var(--border)" },
] as const;

const COMPACT_NUMBER = new Intl.NumberFormat("zh-CN", { notation: "compact" });
const COMPACT_NUMBER_1 = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

/** Production charts share the report and language-filter contract. */
export function TanStackCodeStatsCharts({
  report,
  language,
  onLanguageChange,
}: {
  report: CodeStatsReport;
  language: string;
  onLanguageChange: (language: string) => void;
}) {
  const distribution = useMemo(() => languageDistribution(report.languages), [report.languages]);
  const donut = useMemo(() => {
    const rows = distribution;
    return defineChart({
      marks: [
        polar({
          inset: 8,
          radiusRatio: 0.9,
          marks: [
            radialArc(pie(rows, { value: "value" }), {
              innerRadius: ({ radius }) => radius * 0.7,
              color: "name",
              key: "name",
            }),
          ],
          scales: { angle: null, radius: null },
        }),
      ],
      scales: { x: null, y: null },
      color: { domain: rows.map((row) => row.name), range: rows.map((row) => row.color) },
      theme,
      focusRing: false,
      maxFocusDistance: 0,
      tooltip: {
        use: tooltip,
        sticky: false,
        motion: false,
        anchor: "pointer",
        placement: ["right", "left", "bottom", "top"],
        offset: 10,
        content: (points) => {
          const row = points[0]?.datum;
          return {
            rows: row
              ? [
                  {
                    label: row.name,
                    value: `${formatCount(row.value)} 行 · ${percentage(row.value, report.totals.code).toFixed(1)}%`,
                    color: row.color,
                  },
                ]
              : [],
          };
        },
      },
    });
  }, [distribution, report.totals.code]);
  const stacked = useMemo(() => {
    const ranked = [...report.languages]
      .sort((a, b) => b.code - a.code || a.language.localeCompare(b.language))
      .slice(0, 8);
    const rows = ranked.flatMap((row) =>
      composition.map((item) => ({
        language: row.language,
        kind: item.label,
        value: row[item.key],
        key: `${row.language}-${item.key}`,
      })),
    );
    return defineChart({
      marks: [
        crosshair({ x: false, y: { band: { fill: "var(--muted)", fillOpacity: 1 } } }),
        barX(rows, { x: "value", y: "language", color: "kind", key: "key", maxThickness: 22 }),
      ],
      scales: {
        x: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: {
            label: "行数",
            ticks: { format: (value) => COMPACT_NUMBER.format(Number(value)) },
          },
        },
        y: {
          scale: () =>
            scaleBand<string>()
              .domain(ranked.map((row) => row.language))
              .padding(0.3),
        },
      },
      color: { domain: composition.map((item) => item.label), range: composition.map((item) => item.color) },
      theme,
      focus: "group-y",
      maxFocusDistance: Number.POSITIVE_INFINITY,
      focusRing: false,
      tooltip: {
        use: tooltip,
        sticky: false,
        motion: false,
        anchor: "pointer",
        placement: ["right", "left", "bottom", "top"],
        offset: 10,
        content: (points) => {
          const language = points[0]?.datum.language;
          const row = ranked.find((item) => item.language === language);
          return {
            title: language,
            rows: row
              ? composition.map((item) => ({
                  label: item.label,
                  value: `${formatCount(row[item.key])} 行`,
                  color: item.color,
                }))
              : [],
          };
        },
      },
    });
  }, [report.languages]);
  function select(name: string) {
    if (report.languages.some((row) => row.language === name)) onLanguageChange(language === name ? "" : name);
  }
  return (
    <div className="responsive-panels tokei-tanstack">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>语言分布</CardTitle>
          <CardDescription className="text-xs">按代码行占比 · 点击图例筛选明细</CardDescription>
        </CardHeader>
        <CardContent>
          {report.totals.code > 0 ? (
            <>
              <div className="relative h-60 min-w-0">
                <Chart
                  definition={donut}
                  height={240}
                  ariaLabel="各语言代码行分布"
                  onSelect={(point) => {
                    if (point) select(point.datum.name);
                  }}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
                >
                  <strong className="font-mono text-xl tabular-nums">
                    {COMPACT_NUMBER_1.format(report.totals.code)}
                  </strong>
                  <span className="text-muted-foreground text-xs">代码行</span>
                </div>
              </div>
              <div className="responsive-fields gap-1">
                {distribution.map((row) => (
                  <Button
                    key={row.name}
                    variant="ghost"
                    size="bare"
                    disabled={!report.languages.some((item) => item.language === row.name)}
                    aria-pressed={language === row.name}
                    onClick={() => select(row.name)}
                    className="hover:bg-muted aria-pressed:bg-muted flex min-w-0 items-center gap-2 rounded px-2 py-1.5 text-xs"
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: row.color }} />
                    <span className="truncate">{row.name}</span>
                    <span className="text-muted-foreground ml-auto font-mono tabular-nums">
                      {percentage(row.value, report.totals.code).toFixed(1)}%
                    </span>
                  </Button>
                ))}
              </div>
            </>
          ) : (
            <p className="text-muted-foreground flex h-72 items-center justify-center text-sm">
              没有代码行，注释和空白行可在右侧查看。
            </p>
          )}
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>语言行数构成</CardTitle>
          <CardDescription className="text-xs">仅显示代码量前 8 种语言 · 悬停查看行数</CardDescription>
        </CardHeader>
        <CardContent>
          <Chart
            definition={stacked}
            height={320}
            ariaLabel={`各语言代码、注释、空白行，共 ${formatCount(report.totals.lines)} 行，完整数值见下方语言表`}
            onSelect={(point) => {
              if (point) select(point.datum.language);
            }}
          />
          <div className="text-muted-foreground flex justify-center gap-5 text-xs">
            {composition.map((item) => (
              <span key={item.key} className="flex items-center gap-2">
                <span className="size-2.5 rounded-sm" style={{ background: item.color }} />
                {item.label}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
