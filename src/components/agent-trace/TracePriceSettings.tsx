import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { matchTracePrice } from "@/lib/agent-trace/native-pricing";
import { TracePricePolicySettings } from "./TracePricePolicySettings";
import type { PriceContext } from "@/lib/agent-trace/price-policy";
import { NativeSelect } from "@/components/ui/native-select";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TraceModelUsage, TracePrice } from "@/lib/generated/ipc-types";
import { traceApi, traceQuery } from "@/lib/agent-trace/api";
import { priceLabel } from "@/lib/agent-trace/pricing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataGridScrollRegion } from "@/components/ui/data-grid";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
} from "@/components/ui/dialog";

export function PriceSettings({
  prices,
  context,
  models,
  onClose,
}: {
  prices: TracePrice[];
  context?: PriceContext;
  models: TraceModelUsage[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [model, setModel] = useState(models[0]?.model ?? "");
  const [provider, setProvider] = useState(models[0]?.provider ?? "");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<TracePrice | null>(null);
  const [tier, setTier] = useState("standard");
  const [draft, setDraft] = useState({ input: "", cached: "", write: "", output: "" });
  const [error, setError] = useState("");
  const matching = useQuery({
    queryKey: ["agent-trace", "match-price", model, provider, context],
    queryFn: () => matchTracePrice(model, provider, context),
    enabled: !!model.trim(),
    retry: false,
  });
  const matched = matching.data ?? null;
  const catalogue = useMemo(() => prices.filter((p) => p.source !== "custom" && p.source !== "binding"), [prices]);
  const candidates = useMemo(
    () => catalogue.filter((p) => `${p.provider} ${p.model}`.toLowerCase().includes(search.toLowerCase())).slice(0, 50),
    [catalogue, search],
  );
  const save = useMutation({
    mutationFn: traceApi.savePrices,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: traceQuery.prices });
      await client.invalidateQueries({ queryKey: ["agent-trace", "valuation"] });
      await client.invalidateQueries({ queryKey: ["agent-trace", "match-price"] });
      onClose();
    },
  });
  function commit(p: TracePrice) {
    if (!matching.isSuccess) {
      setError(matching.error ? String(matching.error) : "正在读取适用价格，请稍后保存。");
      return;
    }
    if (matched?.binding) {
      setError("请先移除当前适用的目录绑定，再保存固定价格。");
      return;
    }
    if (!model.trim() || !provider.trim()) {
      setError("保存固定价格需要填写模型和服务商；服务商未记录时可使用目录绑定。");
      return;
    }
    const next = {
      ...p,
      model: model.trim(),
      provider: provider.trim(),
      aliases: [],
      source: "custom",
      checkedAt: new Date().toISOString(),
    };
    save.mutate([
      ...prices.filter(
        (v) =>
          v.source === "custom" &&
          !(v.model === next.model && (!v.provider || v.provider.toLowerCase() === next.provider.toLowerCase())),
      ),
      next,
    ]);
  }
  function manual() {
    setError("");
    if (
      [draft.input, draft.output].some((s) => !s.trim()) ||
      Object.values(draft).some((s) => s !== "" && (!Number.isFinite(Number(s)) || Number(s) < 0 || Number(s) > 1e6))
    ) {
      setError("填写非负输入和输出价格；缓存价格可留空表示未知。");
      return;
    }
    commit({
      model,
      provider,
      input: Number(draft.input),
      cached: Number(draft.cached),
      output: Number(draft.output),
      cacheWrite: draft.write === "" ? null : Number(draft.write),
      longThreshold: null,
      longInputMultiplier: 1,
      longOutputMultiplier: 1,
      source: "custom",
      checkedAt: "",
      aliases: [],
      snapshot: "",
      warnings: [],
      cacheWriteAmbiguous: false,
      rates: Object.entries(draft)
        .filter(([, v]) => v !== "")
        .map(([kind, v]) => ({ kind, tier, aboveTokens: 0, upToTokens: null, usdPerMillion: Number(v) })),
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>价格与映射</DialogTitle>
          <DialogDescription>按日志中的服务商与模型绑定价目。保存后重算该组合的费用，不修改日志。</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <label className="block space-y-2 text-sm">
            <span>当前会话模型</span>
            <NativeSelect
              aria-label="当前会话计价模型"
              className="bg-background border-input w-full rounded-md border p-2"
              value={models.findIndex((m) => m.model === model && m.provider === provider)}
              onChange={(e) => {
                const m = models[Number(e.target.value)];
                if (m) {
                  setModel(m.model);
                  setProvider(m.provider);
                  setSelected(null);
                }
              }}
            >
              <option value={-1}>自定义组合</option>
              {models.map((m, i) => (
                <option key={i} value={i}>
                  {m.provider || "服务商未记录"} / {m.model}
                </option>
              ))}
            </NativeSelect>
          </label>
          <div className="responsive-fields">
            <label className="space-y-2 text-sm">
              <span>日志服务商</span>
              <Input aria-label="计价服务商" value={provider} onChange={(e) => setProvider(e.target.value)} />
            </label>
            <label className="space-y-2 text-sm">
              <span>日志模型</span>
              <Input aria-label="计价模型" value={model} onChange={(e) => setModel(e.target.value)} />
            </label>
          </div>
          <p className="text-muted-foreground text-xs">
            {matching.isPending && model.trim()
              ? "正在读取适用价格…"
              : matching.error
                ? String(matching.error)
                : matched
                  ? `${matched.binding || provider.trim() ? "当前匹配" : "回退估算价目"}：${priceLabel(matched)} · ${matched.provider} / ${matched.model}`
                  : "当前未匹配到唯一价目。旧版未绑定服务商的自定义价格需要重新保存。"}
          </p>
          <div className="space-y-3 rounded-md border p-3">
            <label className="block space-y-2 text-sm">
              <span>LiteLLM 价目搜索</span>
              <Input aria-label="搜索 LiteLLM 价目" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <NativeSelect
              aria-label="LiteLLM 价目"
              className="bg-background border-input w-full rounded-md border p-2 text-sm"
              value={selected ? `${selected.provider}\0${selected.model}` : ""}
              onChange={(e) =>
                setSelected(catalogue.find((p) => `${p.provider}\0${p.model}` === e.target.value) ?? null)
              }
            >
              <option value="">选择价目（最多显示 50 条匹配）</option>
              {[...(selected && !candidates.includes(selected) ? [selected] : []), ...candidates].map((p) => (
                <option key={`${p.provider}/${p.model}`} value={`${p.provider}\0${p.model}`}>
                  {p.provider} / {p.model}
                </option>
              ))}
            </NativeSelect>
            {selected && (
              <>
                <p className="text-muted-foreground text-xs break-all">
                  {selected.rates.length} 项单价规则 · {selected.checkedAt} · 版本 {selected.snapshot.slice(0, 12)}
                  。映射保留上下文、缓存与服务等级条件。
                </p>
                {selected.warnings.map((w) => (
                  <p key={w} className="text-warning text-xs">
                    {w}
                  </p>
                ))}
                <DataGridScrollRegion
                  label="LiteLLM 价目规则，可键盘滚动"
                  className="max-h-40 rounded-md border text-xs"
                  focusable={selected.rates.length > 0}
                >
                  <DataGridRecords
                    aria-label="LiteLLM 价目分档规则"
                    className="w-full text-left"
                    unwrapped
                    records={selected.rates.map((r, i) => {
                      return {
                        id: String(i),
                        cells: [
                          <th scope="row" className="text-left font-normal">
                            {r.kind}
                          </th>,
                          <td>{r.tier}</td>,
                          <td>
                            {r.aboveTokens === 0 ? "0" : `>${r.aboveTokens}`} — {r.upToTokens ?? "不限"}
                          </td>,
                          <td>{r.usdPerMillion}</td>,
                        ],
                        renderRow: (__gridCells: DataGridRowContent) => <tr>{__gridCells}</tr>,
                      };
                    })}
                    header={
                      <>
                        <thead>
                          <tr>
                            <th scope="col">计费项</th>
                            <th scope="col">等级</th>
                            <th scope="col">上下文范围</th>
                            <th scope="col">USD / 百万</th>
                          </tr>
                        </thead>
                      </>
                    }
                  />
                </DataGridScrollRegion>
              </>
            )}
            <Button
              disabled={!selected || save.isPending || !matching.isSuccess || !!matched?.binding}
              onClick={() => {
                if (selected) commit(selected);
              }}
            >
              保存当前价目快照（固定）
            </Button>
          </div>
          <TracePricePolicySettings model={model} provider={provider} selected={selected} context={context} />
          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm">自定义固定单价</summary>
            <div className="mt-3 space-y-3">
              <p className="text-muted-foreground text-xs">
                USD / 百万 Token。仅适用于所选服务等级，保存后替换该组合原有映射和分档规则；缓存留空表示未知。
              </p>
              <label className="block text-sm">
                服务等级
                <NativeSelect
                  aria-label="自定义服务等级"
                  className="bg-background border-input mt-2 w-full rounded-md border p-2"
                  value={tier}
                  onChange={(e) => setTier(e.target.value)}
                >
                  {["standard", "priority", "flex", "batch"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </NativeSelect>
              </label>
              <div className="responsive-fields">
                {(
                  [
                    { key: "input", label: "未缓存输入" },
                    { key: "cached", label: "缓存读取（可留空）" },
                    { key: "write", label: "缓存写入（可留空）" },
                    { key: "output", label: "输出（含推理）" },
                  ] as const
                ).map((f) => (
                  <label key={f.key} className="space-y-2 text-xs">
                    <span>{f.label}</span>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      aria-label={`${f.label}单价`}
                      value={draft[f.key]}
                      onChange={(e) => setDraft((v) => ({ ...v, [f.key]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
              <Button disabled={save.isPending || !matching.isSuccess || !!matched?.binding} onClick={manual}>
                保存自定义价格
              </Button>
            </div>
          </details>
          {(error || save.error) && (
            <p role="alert" className="text-destructive text-sm">
              {error || String(save.error)}
            </p>
          )}
          <div className="flex justify-end">
            <Button variant="outline" disabled={save.isPending} onClick={onClose}>
              关闭
            </Button>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
