import { Button } from "@/components/ui/button";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCount, languageDistribution, percentage } from "@/lib/code-stats";
import type { CodeStatsReport } from "@/types/code-stats";

const tick = { fill: "var(--muted-foreground)", fontSize: 11 };
const composition = [
  { key: "code", label: "代码", color: "var(--primary)" },
  { key: "comments", label: "注释", color: "var(--muted-foreground)" },
  { key: "blanks", label: "空白", color: "var(--border)" },
];
const tooltipStyle = {
  background: "var(--popover)",
  color: "var(--popover-foreground)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  fontSize: 12,
};

export function CodeStatsCharts({
  report,
  language,
  onLanguageChange,
}: {
  report: CodeStatsReport;
  language: string;
  onLanguageChange: (language: string) => void;
}) {
  const distribution = languageDistribution(report.languages);
  const ranked = report.languages.slice(0, 8);
  return (
    <div className="responsive-panels">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>语言分布</CardTitle>
          <CardDescription>按代码行占比 · 点击图例筛选下方明细</CardDescription>
        </CardHeader>
        <CardContent>
          {report.totals.code > 0 ? (
            <>
              <div
                role="img"
                aria-label={`代码行分布，共 ${formatCount(report.totals.code)} 行，详见下方图例和语言表`}
                className="h-60 min-w-0"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={distribution}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={72}
                      outerRadius={100}
                      paddingAngle={distribution.length > 1 ? 2 : 0}
                      stroke="var(--card)"
                      isAnimationActive={false}
                    >
                      {distribution.map((row) => (
                        <Cell key={row.name} fill={row.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value, name) =>
                        typeof value === "number"
                          ? [`${formatCount(value)} 行 · ${percentage(value, report.totals.code).toFixed(1)}%`, name]
                          : ["—", name]
                      }
                      contentStyle={tooltipStyle}
                      itemStyle={{ color: "var(--foreground)" }}
                    />
                    <text
                      x="50%"
                      y="46%"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--foreground)"
                      className="font-mono text-xl font-semibold"
                    >
                      {new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(
                        report.totals.code,
                      )}
                    </text>
                    <text x="50%" y="57%" textAnchor="middle" fill="var(--muted-foreground)" fontSize={12}>
                      代码行
                    </text>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="responsive-fields gap-1">
                {distribution.map((row) => {
                  const selectable = report.languages.some((item) => item.language === row.name);
                  return (
                    <Button
                      variant="ghost"
                      size="bare"
                      key={row.name}
                      type="button"
                      disabled={!selectable}
                      aria-pressed={language === row.name}
                      onClick={() => onLanguageChange(language === row.name ? "" : row.name)}
                      className="hover:bg-muted aria-pressed:bg-muted flex min-w-0 items-center gap-2 rounded px-2 py-1.5 text-xs disabled:cursor-default"
                    >
                      <span className="size-2 shrink-0 rounded-full" style={{ background: row.color }} />
                      <span className="truncate">{row.name}</span>
                      <span className="text-muted-foreground ml-auto font-mono tabular-nums">
                        {percentage(row.value, report.totals.code).toFixed(1)}%
                      </span>
                    </Button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="text-muted-foreground flex h-72 items-center justify-center text-sm">
              没有代码行，注释和空白行可在右侧查看。
            </div>
          )}
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>语言行数构成</CardTitle>
          <CardDescription>代码量前 8 种语言 · 悬停查看各类行数</CardDescription>
        </CardHeader>
        <CardContent>
          <div
            role="img"
            aria-label="各语言代码、注释、空白行的堆叠条形图，完整数值见语言汇总表"
            className="h-80 min-w-0"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={ranked}
                layout="vertical"
                margin={{ top: 8, right: 16, bottom: 4, left: 0 }}
                barSize={18}
                accessibilityLayer
              >
                <CartesianGrid stroke="var(--border)" horizontal={false} strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  tick={tick}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                  tickFormatter={(value: number) =>
                    new Intl.NumberFormat("zh-CN", { notation: "compact" }).format(value)
                  }
                />
                <YAxis dataKey="language" type="category" width={100} tick={tick} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value) => (typeof value === "number" ? `${formatCount(value)} 行` : "—")}
                  contentStyle={tooltipStyle}
                  cursor={{ fill: "var(--muted)" }}
                />
                {composition.map((item) => (
                  <Bar
                    key={item.key}
                    dataKey={item.key}
                    name={item.label}
                    stackId="lines"
                    fill={item.color}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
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
