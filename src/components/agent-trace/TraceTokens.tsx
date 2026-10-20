import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import type { NativeCost } from "@/lib/agent-trace/native-pricing";
import { PriceSettings } from "./TracePriceSettings";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { Settings2 } from "lucide-react";
import { traceApi, traceQuery } from "@/lib/agent-trace/api";
import { compact, count, percent, usd } from "@/lib/agent-trace/metrics";
import type { TraceAnalysis, TracePrice } from "@/lib/generated/ipc-types";
import { LITELLM_SOURCE, priceLabel } from "@/lib/agent-trace/pricing";
import { Button } from "@/components/ui/button";
import { DataGridScrollRegion } from "@/components/ui/data-grid";

import { TraceMetric, TracePanel, TracePager } from "./TraceCommon";
import type { TraceFocus } from "@/lib/agent-trace/timeline";

export function TraceTokens({
  analysis,
  turnId,
  prices,
  cost,
  onEvidence,
  onLocate,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  prices?: TracePrice[];
  cost: NativeCost;
  onEvidence: (line: number) => void;
  onLocate?: (focus: TraceFocus) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [settings, setSettings] = useState(false);
  const client = useQueryClient();
  const catalogue = useQuery({
    queryKey: traceQuery.prices,
    queryFn: traceApi.prices,
    enabled: settings && !prices,
    staleTime: Infinity,
    retry: false,
  });
  const priceStatus = useQuery({
    queryKey: ["agent-trace", "price-status"],
    queryFn: traceApi.priceStatus,
    retry: false,
  });
  const update = useMutation({
    mutationFn: traceApi.updatePrices,
    onSuccess: async (status) => {
      client.setQueryData(["agent-trace", "price-status"], status);
      await client.invalidateQueries({ queryKey: traceQuery.prices });
      await client.invalidateQueries({ queryKey: ["agent-trace", "valuation"] });
      await client.invalidateQueries({ queryKey: ["agent-trace", "match-price"] });
    },
  });
  const request = { sessionId: analysis.session.id, turnId, offset, limit: 500, kind: null, query: null };
  const points = useQuery({
    queryKey: ["agent-trace", "usage", request, analysis.revision],
    queryFn: () => traceApi.usage(request),
    retry: false,
  });
  const s = analysis.summary;
  const data = (points.data?.items ?? []).map((p, i) => ({
    ...p,
    index: offset + i + 1,
    input: Math.max(0, p.tokens.input - p.tokens.cached - p.tokens.cacheWrite),
    cached: p.tokens.cached,
    cacheWrite: p.tokens.cacheWrite,
    output: p.tokens.output,
    reasoning: p.tokens.reasoning,
    pressure: p.contextTokens != null && p.contextWindow ? (p.contextTokens / p.contextWindow) * 100 : null,
  }));
  const label = turnId ? "当前 Turn" : "全会话";
  return (
    <div className="space-y-4">
      <div className="responsive-metrics">
        <TraceMetric
          label="Token 等价成本（USD）"
          value={usd(cost.usd)}
          detail={cost.complete ? `${label} · 已知价格覆盖完整用量` : "已知部分；缺失用量不按零计价"}
        />
        <TraceMetric
          label="价格覆盖率"
          value={percent(cost.coverage)}
          help="可计价的输入与输出 Token / 当前范围已记录的输入与输出 Token。日志未记录的用量不在分母内。"
        />
        <TraceMetric
          label="输入缓存读取率"
          value={percent(s.tokens.input > 0 ? s.tokens.cached / s.tokens.input : null)}
        />
        <TraceMetric
          label="推理输出占比"
          value={percent(s.tokens.output > 0 ? s.tokens.reasoning / s.tokens.output : null)}
          help="推理 Token 已包含在输出总量中，不额外计价。"
        />
      </div>
      <TracePanel
        title="模型成本明细"
        help="按本地价格表计算 API Token 等价成本，不是 应用订阅扣费或账单。不含独立工具费及地区加价。未记录服务等级时按标准价估算。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => update.mutate()}>
              {update.isPending ? "更新中…" : "更新 LiteLLM 价格"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setSettings(true)}>
              <Settings2 className="size-3.5" />
              价格与映射
            </Button>
          </div>
        }
      >
        <p className="text-muted-foreground mb-4 text-xs">
          API 等价估算 · 服务等级未记录时采用标准价 · 订阅实付金额无法从 Trace 推导
        </p>
        {priceStatus.data && (
          <p className="text-muted-foreground mb-3 text-xs break-all">
            LiteLLM {priceStatus.data.bundled ? "内置快照" : "本地快照"} · {priceStatus.data.checkedAt} ·{" "}
            {priceStatus.data.models} 条价目 / {priceStatus.data.providers} 个服务商 · 版本{" "}
            {priceStatus.data.snapshot.slice(0, 12)}
          </p>
        )}
        {(priceStatus.error || update.error) && (
          <p role="alert" className="text-destructive mb-3 text-xs">
            {String(update.error || priceStatus.error)}；已保存价格未被替换。
          </p>
        )}
        <DataGridScrollRegion
          label="模型与服务商用量计价，可横向滚动"
          axis="horizontal"
          focusable={cost.rows.length > 0}
        >
          <DataGridRecords
            aria-label="模型与服务商用量计价"
            className="w-full text-left text-xs"
            unwrapped
            records={cost.rows.map((row, i) => {
              return {
                id: String(i),
                cells: [
                  <th scope="row" className="py-3 pr-4 text-left font-normal">
                    <div className="font-medium">{row.usage.model || "模型未归因"}</div>
                    <div className="text-muted-foreground mt-1">{row.usage.provider || "服务商未记录"}</div>
                  </th>,
                  <td className="pr-4 font-mono">{count(row.usage.tokens.input)}</td>,
                  <td className="pr-4 font-mono">
                    {count(row.usage.tokens.cached)} / {count(row.usage.tokens.cacheWrite)}
                  </td>,
                  <td className="pr-4 font-mono">{count(row.usage.tokens.output)}</td>,
                  <td className="pr-4">
                    <div>
                      {row.long ? "长上下文" : row.usage.contextKnown ? "短上下文" : "上下文未知"} ·{" "}
                      {row.usage.serviceTier || "按 standard 估算"}
                    </div>
                    {row.reason && <div className="text-warning mt-1">{row.reason}</div>}
                    {row.matchNote && <div className="text-warning mt-1">{row.matchNote}</div>}
                    {row.price && (
                      <div className="text-muted-foreground mt-1">
                        {priceLabel(row.price)} · {row.price.checkedAt}
                        {row.price.snapshot && <> · {row.price.snapshot.slice(0, 12)}</>}
                      </div>
                    )}
                    {row.price?.warnings.map((warning) => (
                      <div key={warning} className="text-muted-foreground mt-1">
                        {warning}
                      </div>
                    ))}
                  </td>,
                  <td className="font-mono font-semibold">{usd(row.usd)}</td>,
                ],
                renderRow: (__gridCells: DataGridRowContent) => <tr className="border-t">{__gridCells}</tr>,
              };
            })}
            header={
              <>
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="pr-4 pb-3">
                      模型 / 服务商
                    </th>
                    <th scope="col" className="pr-4">
                      输入
                    </th>
                    <th scope="col" className="pr-4">
                      缓存读 / 写
                    </th>
                    <th scope="col" className="pr-4">
                      输出
                    </th>
                    <th scope="col" className="pr-4">
                      计价条件
                    </th>
                    <th scope="col">USD</th>
                  </tr>
                </thead>
              </>
            }
          />
        </DataGridScrollRegion>
        {!cost.rows.length && <p className="text-muted-foreground py-6 text-sm">没有可用于计价的用量记录。</p>}
        <details className="text-muted-foreground mt-4 text-xs">
          <summary className="cursor-pointer">计价公式与覆盖边界</summary>
          <div className="mt-3 space-y-2 leading-relaxed">
            <p>
              成本 =（未缓存输入 × 输入价 + 缓存读取 × 缓存读取价 + 缓存写入 × 缓存写入价 + 输出 × 输出价）/
              1,000,000。推理输出已包含在输出中。
            </p>
            <p>
              按服务商、模型、服务等级和逐次上下文档位匹配明确单价；没有对应价格时保留未知。缓存写入时长缺失时不猜测档位。单独的推理价格替代对应输出部分，不重复累计。
            </p>
            <p>
              更新只下载公开价格表，不发送日志。更新后界面按新快照重算；已导出的报告不变。公共价格不包含私有折扣，也不能还原历史账单。
            </p>
            <a href={LITELLM_SOURCE} target="_blank" rel="noreferrer" className="text-primary underline">
              LiteLLM 价格数据来源（MIT）
            </a>
          </div>
        </details>
      </TracePanel>
      <TracePanel
        title="上下文压力"
        help="当前请求输入 Token / 日志记录的上下文窗口。它不是全会话累计 Token 占比；没有窗口数据时保留空缺。"
      >
        <div className="h-60" role="img" aria-label="逐次请求的上下文占用百分比">
          <CartesianChart
            data={data}
            x={{
              key: "index",
            }}
            y={{
              domain: [0, (max: number) => Math.max(100, max)],
              unit: "%",
            }}
            series={[
              {
                key: "pressure",
                label: "上下文占用 %",
                kind: "line",
                color: "var(--chart-3)",
                curve: "linear",
                points: true,
                width: 2,
              },
            ]}
            references={[
              {
                y: 80,
                color: "var(--warning)",
                dash: "4 4",
              },
            ]}
          />
        </div>
        {data.length > 0 && data.every((p) => p.pressure == null) && (
          <p className="text-warning mt-2 text-xs">当前页没有可用的上下文窗口记录，不能绘制占用率。</p>
        )}
      </TracePanel>
      <TracePanel
        title="逐次 Token 增量"
        help="以累计用量差分优先计算，重复快照不重复计数。首次遇到缺失历史的累计值会单独标为未归因，不虚构模型调用。"
      >
        <div className="h-60" role="img" aria-label="逐次输入、缓存和输出 Token 增量">
          <CartesianChart
            data={data}
            x={{
              key: "index",
            }}
            y={{
              format: compact,
            }}
            series={[
              {
                key: "input",
                label: "未缓存输入",
                kind: "area",
                color: "var(--chart-1)",
                stack: "token",
                curve: "linear",
                fill: "var(--chart-1)",
                fillOpacity: 0.25,
              },
              {
                key: "cached",
                label: "缓存读取",
                kind: "area",
                color: "var(--chart-2)",
                stack: "token",
                curve: "linear",
                fill: "var(--chart-2)",
                fillOpacity: 0.25,
              },
              {
                key: "cacheWrite",
                label: "缓存写入",
                kind: "area",
                color: "var(--chart-3)",
                stack: "token",
                curve: "linear",
                fill: "var(--chart-3)",
                fillOpacity: 0.25,
              },
              {
                key: "output",
                label: "输出（含推理）",
                kind: "area",
                color: "var(--chart-4)",
                stack: "token",
                curve: "linear",
                fill: "var(--chart-4)",
                fillOpacity: 0.25,
              },
            ]}
            references={[]}
          />
        </div>
        {points.error && (
          <p className="text-destructive text-sm" role="alert">
            {String(points.error)}
          </p>
        )}
        <TracePager
          offset={offset}
          total={points.data?.total ?? 0}
          size={500}
          onChange={setOffset}
          busy={points.isFetching}
        />
        <p className="text-muted-foreground mt-2 text-xs">图表和下表使用同一页记录；上方总量和费用覆盖完整选定范围。</p>
        <details className="mt-4 text-xs">
          <summary className="cursor-pointer">用量证据（当前页 {data.length} 条）</summary>
          <DataGridScrollRegion
            label="Token 用量证据，可横向和纵向滚动"
            className="mt-3 max-h-72 rounded-md border"
            focusable={data.length > 0}
          >
            <DataGridRecords
              aria-label="Token 用量证据"
              className="w-full text-left"
              unwrapped
              records={data.map((p, __gridIndex) => {
                return {
                  id: String(p.line),
                  cells: [
                    <th scope="row" className="py-1 text-left font-normal">
                      <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => onEvidence(p.line)}>
                        #{p.index} · L{p.line}
                      </Button>
                      {onLocate && p.timestamp != null && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 text-xs"
                          onClick={() =>
                            onLocate({ start: p.timestamp!, end: p.timestamp!, line: p.line, nonce: Date.now() })
                          }
                        >
                          定位时间轴
                        </Button>
                      )}
                    </th>,
                    <td>{p.model || "未归因"}</td>,
                    <td>{count(p.tokens.input)}</td>,
                    <td>{count(p.tokens.output)}</td>,
                    <td>
                      {p.contextTokens != null ? count(p.contextTokens) : "未知"} /{" "}
                      {p.contextWindow != null ? count(p.contextWindow) : "未知"}
                    </td>,
                  ],
                  renderRow: (__gridCells: DataGridRowContent) => <tr className="border-t">{__gridCells}</tr>,
                };
              })}
              header={
                <>
                  <thead>
                    <tr>
                      <th scope="col">序号 / 原始行</th>
                      <th scope="col">模型</th>
                      <th scope="col">输入</th>
                      <th scope="col">输出</th>
                      <th scope="col">上下文</th>
                    </tr>
                  </thead>
                </>
              }
            />
          </DataGridScrollRegion>
        </details>
      </TracePanel>
      {settings && !prices && !catalogue.isSuccess ? (
        <div role="status">
          {catalogue.error ? String(catalogue.error) : "正在读取价目目录…"}
          <Button onClick={() => void catalogue.refetch()}>重试</Button>
          <Button onClick={() => setSettings(false)}>关闭</Button>
        </div>
      ) : (
        settings && (
          <PriceSettings
            context={analysis.session}
            prices={prices ?? catalogue.data ?? []}
            models={s.models}
            onClose={() => setSettings(false)}
          />
        )
      )}
    </div>
  );
}
