import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { traceApi, traceQuery } from "@/lib/agent-trace/api";
import { bindingKey, type PriceContext } from "@/lib/agent-trace/price-policy";
import type { TracePrice, TracePriceBinding, TracePricePolicy } from "@/lib/generated/ipc-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

export function TracePricePolicySettings({
  model,
  provider,
  selected,
  context,
}: {
  model: string;
  provider: string;
  selected: TracePrice | null;
  context?: PriceContext;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: traceQuery.pricePolicy,
    queryFn: traceApi.pricePolicy,
    retry: false,
    staleTime: Infinity,
  });
  const [scope, setScope] = useState(context?.sourceId ? "source" : context?.application ? "application" : "global");
  const [order, setOrder] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: traceApi.savePricePolicy,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: traceQuery.pricePolicy });
      await client.invalidateQueries({ queryKey: ["agent-trace", "valuation"] });
      await client.invalidateQueries({ queryKey: ["agent-trace", "match-price"] });
    },
  });
  const policy = query.data;
  function commit(value: TracePricePolicy) {
    save.mutate(value);
  }
  function bind() {
    if (!policy || !selected) return;
    const binding: TracePriceBinding = {
      model: model.trim(),
      provider: provider.trim().toLowerCase(),
      application: scope === "global" ? "" : (context?.application ?? ""),
      sourceId: scope === "source" ? (context?.sourceId ?? "") : "",
      targetModel: selected.model,
      targetProvider: selected.provider,
    };
    commit({ ...policy, bindings: [...policy.bindings.filter((b) => bindingKey(b) !== bindingKey(binding)), binding] });
  }
  if (!policy)
    return (
      <div role="status" className="text-sm">
        {query.error ? `读取匹配策略失败：${String(query.error)}` : "正在读取匹配策略…"}
        {query.error && (
          <Button variant="outline" onClick={() => void query.refetch()}>
            重试
          </Button>
        )}
      </div>
    );
  return (
    <div className="space-y-3">
      <label className="block space-y-2 text-sm">
        <span>目录绑定范围</span>
        <NativeSelect aria-label="目录绑定范围" value={scope} onChange={(e) => setScope(e.target.value)}>
          {context?.sourceId && <option value="source">当前来源</option>}
          {context?.application && <option value="application">当前应用（{context.application}）</option>}
          <option value="global">所有应用</option>
        </NativeSelect>
      </label>
      <p className="text-muted-foreground text-xs">
        服务商留空只绑定未记录服务商的日志。来源绑定优先于应用绑定，应用绑定优先于全局绑定；绑定优先于固定单价。
      </p>
      <Button disabled={!selected || !model.trim() || save.isPending} onClick={bind}>
        保存目录绑定（跟随更新）
      </Button>
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm">自动匹配优先级与已有绑定</summary>
        <div className="mt-3 space-y-3">
          <label className="block space-y-2 text-sm">
            <span>供应商优先级（从左到右，逗号分隔）</span>
            <Input
              aria-label="供应商优先级"
              value={order ?? policy.providerOrder.join(", ")}
              onChange={(e) => setOrder(e.target.value)}
            />
          </label>
          <p className="text-muted-foreground text-xs">
            仅用于未记录服务商的自动匹配。留空按精确模型名、供应商名称稳定排序；优先级不代表官方归属。
          </p>
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() =>
              commit({
                ...policy,
                providerOrder: (order ?? policy.providerOrder.join(","))
                  .split(/[,，\n]/)
                  .map((v) => v.trim().toLowerCase())
                  .filter(Boolean),
              })
            }
          >
            保存供应商优先级
          </Button>
          <p className="text-muted-foreground text-xs">
            移除绑定后恢复固定单价或自动匹配。固定单价仍按日志服务商与模型在所有应用中生效。
          </p>
          <div
            role="region"
            aria-label="目录价目绑定列表，可键盘滚动"
            tabIndex={policy.bindings.length > 0 ? 0 : undefined}
            className="focus-windows max-h-48 overflow-auto rounded-md border p-2"
          >
            {policy.bindings.length === 0 ? (
              <p className="text-muted-foreground text-xs">尚无目录绑定。</p>
            ) : (
              <ul className="space-y-2">
                {policy.bindings.map((b) => (
                  <li key={bindingKey(b)} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 break-all">
                      {b.application || "所有应用"}
                      {b.sourceId ? ` / ${b.sourceId}` : ""} · {b.provider || "服务商未记录"} / {b.model} →{" "}
                      {b.targetProvider} / {b.targetModel}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={save.isPending}
                      aria-label={`移除绑定 ${b.model} ${b.application} ${b.sourceId}`}
                      onClick={() =>
                        commit({ ...policy, bindings: policy.bindings.filter((v) => bindingKey(v) !== bindingKey(b)) })
                      }
                    >
                      移除
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </details>
      {save.error && (
        <p role="alert" className="text-destructive text-sm">
          {String(save.error)}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-xs">
          匹配策略已保存。
        </p>
      )}
    </div>
  );
}
