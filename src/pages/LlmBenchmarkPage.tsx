import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { CodePreview } from "@/components/ui/code-highlight";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DataGridScrollRegion } from "@/components/ui/data-grid";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { notifyOperationError, notifyOperationSuccess, formatError } from "@/lib/feedback";
import { STATE_COPY } from "@/lib/state-copy";
import {
  saveBenchmarkReport,
  benchmarkDistribution,
  benchmarkRequestTrend,
  benchmarkSummary,
  benchmarkSampleRates,
  validateBenchmarkConfig,
  cancelBenchmark,
  listBenchmarks,
  startBenchmark,
  type BenchmarkConfig,
  type BenchmarkRun,
} from "@/lib/llm-benchmark";

const statusLabels: Record<string, string> = {
  running: "运行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "应用退出中断",
  success: "成功",
  timeout: "超时",
};
const number = (value: number | null) => (value === null ? "—" : value.toFixed(1));
type ChartSeries = { key: string; name: string; color: string };
function BenchmarkChart({
  title,
  description,
  data,
  xKey = "concurrency",
  xLabel = "并发（请求）",
  unit,
  series,
  kind = "line",
  empty = "尚无可绘制的已返回样本。",
}: {
  title: string;
  description: string;
  data: Record<string, unknown>[];
  xKey?: string;
  xLabel?: string;
  unit: string;
  series: ChartSeries[];
  kind?: "line" | "bar" | "stacked";
  empty?: string;
}) {
  const hasValues = data.some((row) =>
    series.some((item) => typeof row[item.key] === "number" && Number.isFinite(row[item.key])),
  );

  return (
    <section className="min-w-0 space-y-2 rounded-lg border p-4" aria-label={title}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-muted-foreground text-xs">{description}</p>
      {hasValues ? (
        <div className="h-72">
          <CartesianChart
            data={data}
            x={{
              key: xKey,
              label: xLabel,
            }}
            y={{
              label: unit,
              integer: !(unit !== "请求数"),
            }}
            series={[
              series.map((item) =>
                kind === "line"
                  ? {
                      key: item.key,
                      label: item.name,
                      kind: "line",
                      color: item.color,
                      curve: "linear",
                      points: true,
                    }
                  : {
                      key: item.key,
                      label: item.name,
                      kind: "bar",
                      color: item.color,
                      stack: kind === "stacked" ? "outcomes" : undefined,
                      fill: item.color,
                    },
              ),
            ]}
            references={[]}
            formatLabel={(value) => `${xLabel}：${value}`}
            formatValue={(value) => (typeof value === "number" ? `${number(value)} ${unit}` : "缺失")}
            legend={true}
          />
        </div>
      ) : (
        <p className="text-muted-foreground py-8 text-sm">{empty}</p>
      )}
    </section>
  );
}
function Results({ run }: { run: BenchmarkRun }) {
  const summary = benchmarkSummary(run);
  const [exporting, setExporting] = useState(false);
  const exportPending = useRef(false);
  const [exportMessage, setExportMessage] = useState("");
  const [exportError, setExportError] = useState("");
  async function download(format: "json" | "csv" | "md") {
    if (exportPending.current) return;
    exportPending.current = true;
    setExporting(true);
    setExportMessage("");
    setExportError("");
    try {
      const path = await saveBenchmarkReport(run, format);
      if (path) {
        setExportMessage(`报告已保存：${path}`);
        notifyOperationSuccess("报告已保存", path);
      } else setExportMessage("已取消导出，未写入文件。");
    } catch (error) {
      setExportError(`报告保存失败：${formatError(error)}`);
      notifyOperationError("报告保存失败", error);
    } finally {
      exportPending.current = false;
      setExporting(false);
    }
  }
  const finished = run.samples.filter((s) => !s.warmup).length;
  const planned = run.config.requests * run.config.concurrency.length;
  const warmups = run.samples.filter((s) => s.warmup).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <strong className="text-sm break-all">{run.config.model}</strong>
          <span className="text-muted-foreground text-xs tabular-nums">
            {statusLabels[run.state] ?? run.state} · 在途 {run.inFlight} · 正式请求 {finished}/{planned} · 预热{" "}
            {warmups}/{run.config.warmup}
          </span>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {(["json", "csv", "md"] as const).map((format) => (
            <Button key={format} size="sm" variant="outline" disabled={exporting} onClick={() => void download(format)}>
              导出 {format.toUpperCase()}
            </Button>
          ))}
        </div>
      </div>
      {exporting && (
        <p role="status" className="text-sm">
          正在选择保存位置或写入报告…
        </p>
      )}
      {exportMessage && (
        <p role="status" className="text-sm break-all">
          {exportMessage}
        </p>
      )}
      {exportError && (
        <p role="alert" className="text-destructive text-sm break-all">
          {exportError}
        </p>
      )}
      <progress aria-label="正式请求完成进度" className="h-2 w-full" value={finished} max={Math.max(planned, 1)} />
      {run.error && (
        <Alert variant="destructive">
          <AlertDescription>{run.error}</AlertDescription>
        </Alert>
      )}
      <DataGridScrollRegion label="并发档位测试结果，可横向滚动" axis="horizontal" className="rounded-lg border">
        <DataGridRecords
          aria-label="并发档位测试结果"
          className="w-full min-w-[1050px] text-left text-sm whitespace-nowrap"
          unwrapped
          records={summary.map((s, __gridIndex) => {
            return {
              id: String(s.concurrency),
              cells: [
                <th scope="row" className="p-2 text-left font-medium">
                  {s.concurrency}
                </th>,
                <td className="p-2">
                  {s.attempted}/{run.config.requests}
                </td>,
                <td className="p-2">{s.success}</td>,
                <td className="p-2">
                  {s.failed}/{s.timeout}/{s.cancelled}
                </td>,
                <td className="p-2">
                  {number(s.firstP50)}（{s.firstSamples}）
                </td>,
                <td className="p-2">
                  {number(s.p50)}/{number(s.p90)}/{number(s.p95)}
                </td>,
                <td className="p-2">
                  {!s.measured
                    ? run.state === "running"
                      ? "档位未结束"
                      : "无墙钟记录"
                    : s.tokensPerSecond === null
                      ? "usage 不足"
                      : number(s.tokensPerSecond)}
                </td>,
                <td className="p-2">{!s.measured ? "无墙钟记录" : number(s.charactersPerSecond)}</td>,
                <td className="p-2">{!s.measured ? "无墙钟记录" : number(s.requestsPerSecond)}</td>,
                <td className="p-2">
                  {s.usageSamples}/{s.success}
                </td>,
              ],
              renderRow: (__gridCells: DataGridRowContent) => <tr className="border-t">{__gridCells}</tr>,
            };
          })}
          header={
            <>
              <thead>
                <tr>
                  {[
                    "并发",
                    "已结束/计划",
                    "成功",
                    "失败/超时/取消",
                    "首正文 P50 ms（样本）",
                    "耗时 P50/P90/P95 ms",
                    "Token/s",
                    "字符/s",
                    "成功请求/s",
                    "usage 样本/成功",
                  ].map((t) => (
                    <th key={t} scope="col" className="p-2">
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
            </>
          }
        />
      </DataGridScrollRegion>
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <BenchmarkChart
          title="完整请求延迟分位数"
          description="仅正式成功请求；按档位顺序比较 P50/P90/P95。"
          data={summary}
          unit="毫秒（ms）"
          series={[
            { key: "p50", name: "P50", color: "var(--chart-1)" },
            { key: "p90", name: "P90", color: "var(--chart-2)" },
            { key: "p95", name: "P95", color: "var(--chart-3)" },
          ]}
        />
        <BenchmarkChart
          title="首正文响应延迟"
          description="发出请求至首正文增量；仅限成功且返回正文的请求，缺失不按 0 计。"
          data={summary}
          unit="毫秒（ms）"
          series={[
            { key: "firstP50", name: "首正文 P50", color: "var(--chart-1)" },
            { key: "firstP90", name: "首正文 P90", color: "var(--chart-2)" },
            { key: "firstP95", name: "首正文 P95", color: "var(--chart-3)" },
          ]}
        />
        <BenchmarkChart
          title="输出 Token 吞吐"
          description="成功请求 usage 输出 Token ÷ 档位墙钟秒数；缺 usage 或档位未结束留空。"
          data={summary}
          unit="Token/s"
          series={[{ key: "tokensPerSecond", name: "输出 Token/s", color: "var(--chart-1)" }]}
          empty="尚无同时具备完整 usage 和墙钟记录的档位。"
        />
        <BenchmarkChart
          title="正文字符吞吐"
          description="成功请求正文字符 ÷ 档位墙钟秒数，不含推理文本；字符数不等于 Token。"
          data={summary}
          unit="字符/s"
          series={[{ key: "charactersPerSecond", name: "正文字符/s", color: "var(--chart-2)" }]}
          empty="尚无具备成功正文样本和墙钟记录的档位。"
        />
        <BenchmarkChart
          title="成功请求速率"
          description="成功请求数 ÷ 档位墙钟秒数；窗口包含失败请求耗时。"
          data={summary}
          unit="请求/s"
          series={[{ key: "requestsPerSecond", name: "成功请求/s", color: "var(--chart-3)" }]}
          empty="档位结束并记录墙钟时间后显示速率。"
        />
        <BenchmarkChart
          title="请求结果组成"
          description="已返回的正式请求按结果堆叠；不含预热与在途。"
          data={summary.filter((s) => s.attempted > 0)}
          unit="请求数"
          kind="stacked"
          series={[
            { key: "success", name: "成功", color: "var(--chart-1)" },
            { key: "failed", name: "失败", color: "var(--chart-4)" },
            { key: "timeout", name: "超时", color: "var(--chart-3)" },
            { key: "cancelled", name: "取消", color: "var(--muted-foreground)" },
          ]}
        />
        <BenchmarkChart
          title="成功请求耗时分布"
          description="正式成功请求按耗时等宽分 10 桶，左闭右开、末桶含最大值。"
          data={benchmarkDistribution(run)}
          xKey="range"
          xLabel="完整请求耗时区间（ms）"
          unit="请求数"
          kind="bar"
          series={[{ key: "count", name: "成功样本数", color: "var(--chart-2)" }]}
        />
        <BenchmarkChart
          title="逐请求延迟趋势"
          description="按返回顺序显示最近 200 个正式样本；失败线含失败、超时和取消，首正文缺失处断开。"
          data={benchmarkRequestTrend(run)}
          xKey="order"
          xLabel="正式请求返回序号"
          unit="毫秒（ms）"
          series={[
            { key: "successMs", name: "成功总耗时", color: "var(--chart-1)" },
            { key: "failureMs", name: "非成功总耗时", color: "var(--chart-4)" },
            { key: "firstContentMs", name: "成功首正文", color: "var(--chart-2)" },
          ]}
        />
      </div>
      <details className="rounded-lg border p-3 text-sm">
        <summary>指标口径与配置快照</summary>
        <p className="mt-2">
          预热不计入统计；成功请求的耗时采用最近秩分位数。Token 吞吐仅使用服务 usage，任一成功请求缺失 usage
          时整档留空，档位结束后显示。
        </p>
        <p className="mt-2">
          排队时间从本档任务创建至发出请求；首正文和首推理从发出请求计时。生成阶段为首正文至最后正文；数据块间隔包含正文或推理增量，不等同逐
          Token 延迟。聚合吞吐 = 本档成功请求的输出总量 ÷
          本档墙钟时间；失败请求耗时也包含在该窗口中。取消后未发出的请求不计为尝试。 成功请求速率 = 成功数 ÷
          本档墙钟秒数。单请求输出速度 = 输出量 ÷ 完整请求秒数（含首响应等待），不代表纯解码速度；服务 usage
          可能包含推理 Token。
        </p>
        <CodePreview
          className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap"
          text={JSON.stringify(run.config, null, 2)}
        />
      </details>
      <details className="rounded-lg border p-3 text-sm">
        <summary>逐请求记录（{run.samples.length}）</summary>
        {run.samples.length > 200 && (
          <p className="text-muted-foreground mt-2">页面仅显示最近 200 条；导出包含本次运行的完整记录。</p>
        )}
        <DataGridScrollRegion
          label="逐请求性能明细，可横向和纵向滚动"
          className="mt-2 max-h-96 rounded-md border"
          focusable={run.samples.length > 0}
        >
          <DataGridRecords
            aria-label="逐请求性能明细（最近 200 条）"
            className="w-full min-w-[1000px] text-left whitespace-nowrap"
            unwrapped
            records={run.samples.slice(-200).map((s, i) => {
              return {
                id: String(i),
                cells: [
                  <th scope="row" className="p-2 text-left font-medium">
                    {s.warmup ? "预热" : s.concurrency}/{s.index + 1}
                  </th>,
                  <td className="p-2">{statusLabels[s.status]}</td>,
                  <td className="p-2">{number(s.queueMs)}</td>,
                  <td className="p-2">
                    {number(s.firstContentMs)}/{number(s.firstReasoningMs)}
                  </td>,
                  <td className="p-2">{number(s.durationMs)}</td>,
                  <td className="p-2">
                    {number(
                      s.lastContentMs !== null && s.firstContentMs !== null ? s.lastContentMs - s.firstContentMs : null,
                    )}
                  </td>,
                  <td className="p-2">{s.outputTokens ?? "未返回"}</td>,
                  <td className="p-2">{number(benchmarkSampleRates(s).tokensPerSecond)}</td>,
                  <td className="p-2">{number(benchmarkSampleRates(s).charactersPerSecond)}</td>,
                  <td className="max-w-72 p-2 break-words whitespace-normal">{s.error ?? "—"}</td>,
                ],
                renderRow: (__gridCells: DataGridRowContent) => <tr className="border-t">{__gridCells}</tr>,
              };
            })}
            header={
              <>
                <thead>
                  <tr>
                    {[
                      "并发/序号",
                      "状态",
                      "排队 ms",
                      "首正文/推理 ms",
                      "总耗时 ms",
                      "生成 ms",
                      "输出 Token",
                      "请求 Token/s",
                      "请求字符/s",
                      "错误",
                    ].map((t) => (
                      <th key={t} scope="col" className="p-2">
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
              </>
            }
          />
        </DataGridScrollRegion>
      </details>
    </div>
  );
}
export default function LlmBenchmarkPage() {
  const [params] = useSearchParams();
  const [config, setConfig] = useState<BenchmarkConfig>(() => ({
    endpoint: params.get("endpoint") ?? "",
    model: params.get("model") ?? "",
    prompt: "",
    concurrency: [1],
    requests: 10,
    warmup: 0,
    timeoutSeconds: 120,
    maxTokens: 256,
    temperature: null,
    includeUsage: true,
  }));
  const [steps, setSteps] = useState("1");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const startPending = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelPending = useRef(false);
  const [selected, setSelected] = useState("");
  const [tab, setTab] = useState("config");
  const history = useQuery({
    queryKey: ["llm-benchmarks"],
    queryFn: listBenchmarks,
    refetchInterval: (query) => (query.state.data?.some((r) => r.state === "running") ? 1000 : false),
  });
  const runs = history.data ?? [];
  const active = runs.find((r) => r.state === "running");
  const run = runs.find((r) => r.id === selected) ?? runs[0];
  function update<K extends keyof BenchmarkConfig>(key: K, value: BenchmarkConfig[K]) {
    setConfig((c) => ({ ...c, [key]: value }));
  }
  async function start() {
    if (startPending.current || active) return;
    startPending.current = true;
    setError("");
    setStarting(true);
    try {
      const validated = validateBenchmarkConfig(config, steps, apiKey);
      const id = await startBenchmark(validated, apiKey);
      setSelected(id);
      setTab("results");
      await history.refetch();
    } catch (e) {
      setError(String(e));
    } finally {
      setStarting(false);
      startPending.current = false;
    }
  }
  async function cancel() {
    if (!active || cancelPending.current) return;
    cancelPending.current = true;
    setCancelling(true);
    try {
      await cancelBenchmark(active.id);
      await history.refetch();
    } catch (e) {
      setError(String(e));
    } finally {
      cancelPending.current = false;
      setCancelling(false);
    }
  }
  return (
    <PageShell>
      <ToolPageHead
        title="接口压测"
        help="OpenAI 兼容 Chat Completions 流式接口；保持固定并发，空出的请求会补发，失败不自动重试。"
        actions={
          <>
            <Button variant="outline" disabled={history.isFetching} onClick={() => void history.refetch()}>
              刷新报告
            </Button>
            {active && (
              <Button variant="outline" disabled={cancelling} onClick={() => void cancel()}>
                {cancelling ? "正在停止…" : "停止测试"}
              </Button>
            )}
          </>
        }
      />
      {(error || history.error) && (
        <Alert variant="destructive" className="mb-3">
          <AlertDescription>{error || String(history.error)}</AlertDescription>
        </Alert>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="config">测试配置</TabsTrigger>
          <TabsTrigger value="results">运行结果</TabsTrigger>
          <TabsTrigger value="history">历史对比</TabsTrigger>
        </TabsList>
        <TabsContent value="config">
          <div className="grid gap-4 lg:grid-cols-2">
            <fieldset disabled={starting || !!active} className="space-y-3 rounded-lg border p-4">
              <div className="space-y-2">
                <Label htmlFor="bench-endpoint">接口地址</Label>
                <Input
                  id="bench-endpoint"
                  value={config.endpoint}
                  onChange={(e) => update("endpoint", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bench-model">模型名</Label>
                <Input id="bench-model" value={config.model} onChange={(e) => update("model", e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bench-key">API Key（仅本次会话，不落盘）</Label>
                <Input
                  id="bench-key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bench-prompt">测试文本</Label>
                <Textarea
                  id="bench-prompt"
                  className="min-h-44"
                  value={config.prompt}
                  onChange={(e) => update("prompt", e.target.value)}
                />
              </div>
            </fieldset>
            <fieldset disabled={starting || !!active} className="space-y-3 rounded-lg border p-4">
              <div className="space-y-2">
                <Label htmlFor="bench-steps">并发阶梯（逗号分隔，1–64，最多 8 档）</Label>
                <Input id="bench-steps" value={steps} onChange={(e) => setSteps(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                {(
                  [
                    { key: "requests", label: "每档请求数", min: 1, max: 1000 },
                    { key: "warmup", label: "预热请求数", min: 0, max: 20 },
                    { key: "timeoutSeconds", label: "请求超时（秒）", min: 1, max: 600 },
                    { key: "maxTokens", label: "输出上限（Token）", min: 1, max: 131072 },
                  ] as const
                ).map((f) => (
                  <div key={f.key} className="space-y-2">
                    <Label htmlFor={`bench-${f.key}`}>{f.label}</Label>
                    <Input
                      id={`bench-${f.key}`}
                      type="number"
                      min={f.min}
                      max={f.max}
                      value={config[f.key]}
                      onChange={(e) => update(f.key, Number(e.target.value))}
                    />
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <Label htmlFor="bench-temperature">Temperature（空值使用服务默认）</Label>
                <Input
                  id="bench-temperature"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={config.temperature ?? ""}
                  onChange={(e) => update("temperature", e.target.value === "" ? null : Number(e.target.value))}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={config.includeUsage}
                  onCheckedChange={(checked) => update("includeUsage", checked === true)}
                />
                请求流式 usage（服务不兼容时关闭）
              </label>
              <p className="text-muted-foreground text-xs">
                开始后向所填服务发送测试文本，预热也会产生真实请求与费用；配置与文本随报告保存在本机。
              </p>
              <Button
                disabled={
                  starting || !!active || !config.endpoint.trim() || !config.model.trim() || !config.prompt.trim()
                }
                onClick={() => void start()}
              >
                {starting ? "正在启动…" : "开始测试"}
              </Button>
            </fieldset>
          </div>
        </TabsContent>
        <TabsContent value="results">
          {run ? (
            <Results key={run.id} run={run} />
          ) : (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[200px]" />}
              title={STATE_COPY.empty.title}
              description="跑完一次压测后，延迟与吞吐会列在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          )}
        </TabsContent>
        <TabsContent value="history">
          <p className="text-muted-foreground mb-3 text-xs">显示最近 20 份报告；更早报告仍保存在本机历史目录。</p>
          <StaggerList className="space-y-3">
            {runs.map((item) => (
              <div key={item.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-all">
                    {item.config.model} · {new Date(item.createdAt * 1000).toLocaleString()} ·{" "}
                    {statusLabels[item.state]}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSelected(item.id);
                      setTab("results");
                    }}
                  >
                    查看报告
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs break-all">{item.config.endpoint}</p>
                <div className="flex flex-wrap gap-3 text-sm">
                  {benchmarkSummary(item).map((s) => (
                    <span key={s.concurrency}>
                      并发 {s.concurrency}：成功 {s.success}/{s.attempted} · P95 {number(s.p95)} ms
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </StaggerList>
          {!runs.length && (
            <EmptyState
              className="mt-3 py-6"
              illustration={<DrawerArt className="w-[200px]" />}
              title={STATE_COPY.empty.title}
              description="每次压测的报告都保存在本机，跑过一次就出现在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          )}
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
