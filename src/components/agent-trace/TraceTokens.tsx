import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Settings2 } from "lucide-react";
import { traceApi, traceQuery } from "@/lib/agent-trace/api";
import {
  compact,
  costTotal,
  count,
  DEFAULT_PRICES,
  percent,
  PRICE_CHECKED_AT,
  PRICE_SOURCE,
  usd,
} from "@/lib/agent-trace/metrics";
import type { TraceAnalysis, TracePrice } from "@/lib/generated/ipc-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
} from "@/components/ui/dialog";
import { TraceMetric, TracePanel, TracePager, chartTick, chartTooltip } from "./TraceCommon";
import type { TraceFocus } from "@/lib/agent-trace/timeline";

export function TraceTokens({
  analysis,
  turnId,
  prices,
  onEvidence,
  onLocate,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  prices: TracePrice[];
  onEvidence: (line: number) => void;
  onLocate?: (focus: TraceFocus) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [settings, setSettings] = useState(false);
  const request = { sessionId: analysis.session.id, turnId, offset, limit: 500, kind: null, query: null };
  const points = useQuery({
    queryKey: ["agent-trace", "usage", request, analysis.revision],
    queryFn: () => traceApi.usage(request),
    retry: false,
  });
  const s = analysis.summary;
  const cost = costTotal(s, prices);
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
        help="按本地价格表计算 API Token 等价成本，不是 Codex 订阅扣费或账单。不含独立工具费及地区加价。未记录服务等级时按标准价估算。"
        actions={
          <Button variant="outline" size="sm" onClick={() => setSettings(true)}>
            <Settings2 className="size-3.5" />
            配置单价
          </Button>
        }
      >
        <p className="text-muted-foreground mb-4 text-xs">
          API 等价估算 · {PRICE_CHECKED_AT} 价格快照 · 服务等级未记录时采用标准价 · 订阅实付金额无法从 Trace 推导
        </p>
        <div className="overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="pr-4 pb-3">模型 / 服务商</th>
                <th className="pr-4">输入</th>
                <th className="pr-4">缓存读 / 写</th>
                <th className="pr-4">输出</th>
                <th className="pr-4">计价条件</th>
                <th>USD</th>
              </tr>
            </thead>
            <tbody>
              {cost.rows.map((row, i) => (
                <tr className="border-t" key={i}>
                  <td className="py-3 pr-4">
                    <div className="font-medium">{row.usage.model || "模型未归因"}</div>
                    <div className="text-muted-foreground mt-1">{row.usage.provider || "服务商未记录"}</div>
                  </td>
                  <td className="pr-4 font-mono">{count(row.usage.tokens.input)}</td>
                  <td className="pr-4 font-mono">
                    {count(row.usage.tokens.cached)} / {count(row.usage.tokens.cacheWrite)}
                  </td>
                  <td className="pr-4 font-mono">{count(row.usage.tokens.output)}</td>
                  <td className="pr-4">
                    <div>
                      {row.long ? "长上下文" : row.usage.contextKnown ? "短上下文" : "上下文未知"} ·{" "}
                      {row.usage.serviceTier || "按 standard 估算"}
                    </div>
                    {row.reason && <div className="text-warning mt-1">{row.reason}</div>}
                    {row.price && (
                      <div className="text-muted-foreground mt-1">
                        {row.price.source === "custom" ? "自定义" : "官方快照"} · {row.price.checkedAt}
                      </div>
                    )}
                  </td>
                  <td className="font-mono font-semibold">{usd(row.usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!cost.rows.length && <p className="text-muted-foreground py-6 text-sm">没有可用于计价的用量记录。</p>}
        <details className="text-muted-foreground mt-4 text-xs">
          <summary className="cursor-pointer">计价公式与覆盖边界</summary>
          <div className="mt-3 space-y-2 leading-relaxed">
            <p>
              成本 =（未缓存输入 × 输入价 + 缓存读取 × 缓存读取价 + 缓存写入 × 缓存写入价 + 输出 × 输出价）/
              1,000,000。推理输出已包含在输出中。
            </p>
            <p>
              已知 Fast / Priority 按 2×，Batch / Flex 按 0.5×。内置长上下文阈值为 272,000 输入 Token；GPT-5.4
              按该模型整会话触发，新模型按请求触发。
            </p>
            <p>
              价格快照用于按当前单价重算，不会还原历史账单。GPT-5.6 Sol 当前为促销价格；自定义服务商须显式保存价格。
            </p>
            <a href={PRICE_SOURCE} target="_blank" rel="noreferrer" className="text-primary underline">
              OpenAI 官方价格来源
            </a>
          </div>
        </details>
      </TracePanel>
      <TracePanel
        title="上下文压力"
        help="当前请求输入 Token / 日志记录的上下文窗口。它不是全会话累计 Token 占比；没有窗口数据时保留空缺。"
      >
        <div className="h-60" role="img" aria-label="逐次请求的上下文占用百分比">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ left: 0, right: 12 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis dataKey="index" tick={chartTick} />
              <YAxis tick={chartTick} unit="%" domain={[0, (max: number) => Math.max(100, max)]} />
              <Tooltip contentStyle={chartTooltip} />
              <ReferenceLine y={80} stroke="var(--warning)" strokeDasharray="4 4" />
              <Line
                type="linear"
                dataKey="pressure"
                name="上下文占用 %"
                stroke="var(--chart-3)"
                strokeWidth={2}
                dot={data.length < 30}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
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
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ left: 0, right: 12 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis dataKey="index" tick={chartTick} />
              <YAxis tick={chartTick} tickFormatter={compact} />
              <Tooltip contentStyle={chartTooltip} />
              <Area
                type="linear"
                dataKey="input"
                name="未缓存输入"
                stackId="token"
                stroke="var(--chart-1)"
                fill="var(--chart-1)"
                fillOpacity={0.25}
                isAnimationActive={false}
              />
              <Area
                type="linear"
                dataKey="cached"
                name="缓存读取"
                stackId="token"
                stroke="var(--chart-2)"
                fill="var(--chart-2)"
                fillOpacity={0.25}
                isAnimationActive={false}
              />
              <Area
                type="linear"
                dataKey="cacheWrite"
                name="缓存写入"
                stackId="token"
                stroke="var(--chart-3)"
                fill="var(--chart-3)"
                fillOpacity={0.25}
                isAnimationActive={false}
              />
              <Area
                type="linear"
                dataKey="output"
                name="输出（含推理）"
                stackId="token"
                stroke="var(--chart-4)"
                fill="var(--chart-4)"
                fillOpacity={0.25}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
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
          <div className="mt-3 max-h-72 overflow-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th>序号 / 原始行</th>
                  <th>模型</th>
                  <th>输入</th>
                  <th>输出</th>
                  <th>上下文</th>
                </tr>
              </thead>
              <tbody>
                {data.map((p) => (
                  <tr key={p.line} className="border-t">
                    <td className="py-1">
                      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => onEvidence(p.line)}>
                        #{p.index} · L{p.line}
                      </Button>
                      {onLocate && p.timestamp != null && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() =>
                            onLocate({ start: p.timestamp!, end: p.timestamp!, line: p.line, nonce: Date.now() })
                          }
                        >
                          定位时间轴
                        </Button>
                      )}
                    </td>
                    <td>{p.model || "未归因"}</td>
                    <td>{count(p.tokens.input)}</td>
                    <td>{count(p.tokens.output)}</td>
                    <td>
                      {p.contextTokens != null ? count(p.contextTokens) : "未知"} /{" "}
                      {p.contextWindow != null ? count(p.contextWindow) : "未知"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </TracePanel>
      {settings && (
        <PriceSettings
          prices={prices}
          models={s.models.map((m) => m.model).filter(Boolean)}
          onClose={() => setSettings(false)}
        />
      )}
    </div>
  );
}

function PriceSettings({ prices, models, onClose }: { prices: TracePrice[]; models: string[]; onClose: () => void }) {
  const client = useQueryClient();
  const initial = new Map([...DEFAULT_PRICES, ...prices].map((p) => [p.model, p]));
  const [model, setModel] = useState(models[0] || DEFAULT_PRICES[0].model);
  const [draft, setDraft] = useState(() => ({
    input: initial.get(model)?.input.toString() ?? "",
    cached: initial.get(model)?.cached.toString() ?? "",
    output: initial.get(model)?.output.toString() ?? "",
    cacheWrite: initial.get(model)?.cacheWrite?.toString() ?? "",
    long: initial.get(model)?.longThreshold != null,
  }));
  const [error, setError] = useState("");
  function select(value: string) {
    setModel(value);
    const p = initial.get(value);
    setDraft({
      input: p?.input.toString() ?? "",
      cached: p?.cached.toString() ?? "",
      output: p?.output.toString() ?? "",
      cacheWrite: p?.cacheWrite?.toString() ?? "",
      long: p?.longThreshold != null,
    });
  }
  const save = useMutation({
    mutationFn: (next: TracePrice[]) => traceApi.savePrices(next),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: traceQuery.prices });
      onClose();
    },
  });
  function submit() {
    setError("");
    if (
      !model.trim() ||
      [draft.input, draft.cached, draft.output].some(
        (s) => s.trim() === "" || !Number.isFinite(Number(s)) || Number(s) < 0,
      ) ||
      (draft.cacheWrite !== "" && (!Number.isFinite(Number(draft.cacheWrite)) || Number(draft.cacheWrite) < 0))
    ) {
      setError("填写模型名称与非负单价；缓存写入可留空表示未知。");
      return;
    }
    const next: TracePrice = {
      model: model.trim(),
      input: Number(draft.input),
      cached: Number(draft.cached),
      output: Number(draft.output),
      cacheWrite: draft.cacheWrite === "" ? null : Number(draft.cacheWrite),
      longThreshold: draft.long ? 272000 : null,
      longInputMultiplier: draft.long ? 2 : 1,
      longOutputMultiplier: draft.long ? 1.5 : 1,
      source: "custom",
      checkedAt: new Date().toISOString().slice(0, 10),
    };
    save.mutate([...prices.filter((p) => p.model !== next.model), next]);
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !save.isPending) onClose();
      }}
    >
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>模型单价</DialogTitle>
          <DialogDescription>USD / 百万 Token。保存后按自定义价格重算该模型，不修改会话记录。</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <label className="block space-y-2 text-sm">
            <span>模型</span>
            <Input
              aria-label="计价模型"
              list="trace-price-models"
              value={model}
              onChange={(e) => select(e.target.value)}
            />
            <datalist id="trace-price-models">
              {[...new Set([...models, ...initial.keys()])].map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <div className="responsive-fields">
            {(
              [
                { key: "input", label: "未缓存输入" },
                { key: "cached", label: "缓存读取" },
                { key: "cacheWrite", label: "缓存写入（可留空）" },
                { key: "output", label: "输出（含推理）" },
              ] as const
            ).map((field) => (
              <label key={field.key} className="space-y-2 text-xs">
                <span>{field.label}</span>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  aria-label={`${field.label}单价`}
                  value={draft[field.key]}
                  onChange={(e) => setDraft((d) => ({ ...d, [field.key]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={draft.long}
              onChange={(e) => setDraft((d) => ({ ...d, long: e.target.checked }))}
            />
            输入超过 272K 时，输入 / 缓存价 ×2，输出价 ×1.5
          </label>
          {initial.get(model)?.source !== "custom" && initial.has(model) && (
            <Badge variant="secondary">当前为官方价格快照 · {PRICE_CHECKED_AT}</Badge>
          )}
          {(error || save.error) && (
            <p role="alert" className="text-destructive text-sm">
              {error || String(save.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={save.isPending} onClick={onClose}>
              取消
            </Button>
            <Button disabled={save.isPending} onClick={submit}>
              {save.isPending ? "保存中…" : "保存自定义价格"}
            </Button>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
