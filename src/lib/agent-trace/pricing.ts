import type { TraceModelUsage, TracePrice, TracePriceRate, TraceTokens } from "@/lib/generated/ipc-types";

import { bindingScope, type ResolvedPrice } from "./price-policy";

export const LITELLM_SOURCE = "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json";
export function priceLabel(p: TracePrice) {
  if (p.source === "binding") return "目录绑定";
  return p.source === "custom" ? (p.snapshot ? "固定价目快照" : "自定义价格") : "LiteLLM";
}
function names(p: Pick<TracePrice, "model" | "provider" | "aliases">) {
  const values = [p.model, ...p.aliases];
  const prefix = `${p.provider}/`;
  return values.flatMap((s) => (s.startsWith(prefix) ? [s, s.slice(prefix.length)] : [s]));
}
// Only catalog identities authorize namespace removal; model versions and suffixes remain exact.
function candidateIndex(prices: TracePrice[]) {
  const direct = new Set(prices.flatMap(names));
  const providers = new Set(prices.map((p) => p.provider.toLowerCase()));
  return (model: string) => {
    const result = [model];
    const slash = model.indexOf("/");
    if (slash > 0 && (providers.has(model.slice(0, slash).toLowerCase()) || direct.has(model.slice(slash + 1))))
      result.push(model.slice(slash + 1));
    return result;
  };
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export function matchPrice(usage: Pick<TraceModelUsage, "model" | "provider">, prices: ResolvedPrice[]) {
  const bindings = prices.filter(
    (p) => p.binding?.model === usage.model && p.binding.provider.toLowerCase() === usage.provider.trim().toLowerCase(),
  );
  if (bindings.length) return bindings.sort((a, b) => bindingScope(b.binding!) - bindingScope(a.binding!))[0];
  const ordinary = prices.filter((p) => !p.binding && p.provider.trim());
  if (!usage.provider.trim()) {
    const candidateNames = candidateIndex(ordinary);
    const model = candidateNames(usage.model);
    return (
      ordinary
        .filter((p) => names(p).some((n) => candidateNames(n).some((name) => model.includes(name))))
        .sort(
          (a, b) =>
            (a.preferenceRank ?? Infinity) - (b.preferenceRank ?? Infinity) ||
            Number(b.model === usage.model) - Number(a.model === usage.model) ||
            compare(a.provider.toLowerCase(), b.provider.toLowerCase()) ||
            Number(b.source === "custom") - Number(a.source === "custom") ||
            compare(a.model, b.model) ||
            compare(a.source, b.source) ||
            compare(a.snapshot, b.snapshot),
        )[0] ?? null
    );
  }
  const candidates = ordinary.filter(
    (p) => p.provider.toLowerCase() === usage.provider.trim().toLowerCase() && names(p).includes(usage.model),
  );
  const custom = candidates.filter((p) => p.source === "custom");
  const scope = custom.length ? custom : candidates;
  const exact = scope.filter((p) => p.model === usage.model);
  const selected = exact.length ? exact : scope;
  return selected.length === 1 ? selected[0] : null;
}

export interface CostRow {
  usage: TraceModelUsage;
  price: ResolvedPrice | null;
  usd: number | null;
  reason: string;
  long: boolean;
  pricedTokens: number;
  matchNote: string;
}
const tierName = (s: string) =>
  ({ "": "standard", default: "standard", auto: "standard", fast: "priority", batches: "batch" })[s] ?? s;

function legacyRates(p: TracePrice): TracePriceRate[] {
  const result: TracePriceRate[] = [];
  for (const [kind, value] of [
    ["input", p.input],
    ["cached", p.cached],
    ["write", p.cacheWrite],
    ["output", p.output],
  ] as const) {
    if (value == null) continue;
    result.push({ kind, tier: "standard", aboveTokens: 0, upToTokens: null, usdPerMillion: value });
    if (p.longThreshold != null)
      result.push({
        kind,
        tier: "standard",
        aboveTokens: p.longThreshold,
        upToTokens: null,
        usdPerMillion: value * (kind === "output" ? p.longOutputMultiplier : p.longInputMultiplier),
      });
  }
  return result;
}

function bucketCost(tokens: TraceTokens, context: number | null, tier: string, p: TracePrice) {
  if (tokens.cached + tokens.cacheWrite > tokens.input || tokens.reasoning > tokens.output)
    return { reason: "Token 分类超出总量", usd: null };
  if (p.warnings.some((s) => s.startsWith("未支持的价格条件")))
    return { reason: "价目包含暂不支持的计费条件", usd: null };
  if (tokens.cacheWrite > 0 && p.cacheWriteAmbiguous) return { reason: "未记录缓存写入时长，无法选择价格", usd: null };
  const rates = p.rates.length ? p.rates : legacyRates(p);
  const standardThresholds = rates.filter((r) => r.tier === "standard" && r.aboveTokens > 0).map((r) => r.aboveTokens);
  const contextual = rates.some((r) => r.aboveTokens > 0 || r.upToTokens != null);
  if (contextual && context == null) return { reason: "缺少逐次上下文用量，无法确定价格档位", usd: null };
  if (!rates.some((r) => r.tier === tier)) return { reason: "该服务等级没有明确价格", usd: null };
  // Do not combine standard long-context prices with an unrelated priority/flex multiplier.
  if (
    tier !== "standard" &&
    standardThresholds.some((n) => context != null && context > n) &&
    !rates.some((r) => r.tier === tier && r.aboveTokens > 0 && context != null && context > r.aboveTokens)
  )
    return { reason: "缺少该服务等级的长上下文价目", usd: null };
  function rate(kind: string) {
    const matches = rates
      .filter(
        (r) =>
          r.kind === kind &&
          r.tier === tier &&
          (r.aboveTokens === 0 || (context != null && context > r.aboveTokens)) &&
          (r.upToTokens == null || (context != null && context <= r.upToTokens)),
      )
      .sort((a, b) => b.aboveTokens - a.aboveTokens);
    if (matches.length > 1 && matches[0].aboveTokens === matches[1].aboveTokens) return null;
    return matches[0]?.usdPerMillion ?? null;
  }
  const output = rate("output");
  const parts: [number, number | null, string][] = [
    [tokens.input - tokens.cached - tokens.cacheWrite, rate("input"), "输入"],
    [tokens.cached, rate("cached"), "缓存读取"],
    [tokens.cacheWrite, rate("write"), "缓存写入"],
    [tokens.output - tokens.reasoning, output, "输出"],
    [tokens.reasoning, rate("reasoning") ?? output, "推理输出"],
  ];
  const missing = parts.find(([n, p]) => n > 0 && p == null);
  if (missing) return { reason: `缺少${missing[2]}单价`, usd: null };
  return { reason: "", usd: parts.reduce((sum, [n, p]) => sum + n * (p ?? 0), 0) / 1e6 };
}

export function costRows(models: TraceModelUsage[], prices: TracePrice[]): CostRow[] {
  return models.map((usage) => {
    const p = matchPrice(usage, prices);
    const matchNote = p?.binding
      ? `用户绑定：${p.provider} / ${p.model}（${p.binding.sourceId ? "当前来源" : p.binding.application ? "当前应用" : "全局"}）${p.missingTarget ? "；目录目标已不存在" : "；跟随目录更新"}`
      : p && !usage.provider.trim()
        ? `服务商未记录，${p.preferenceRank != null ? "按配置优先级匹配" : p.model === usage.model ? "按精确模型名及稳定排序回退匹配" : "按目录别名及稳定排序回退匹配"}：${p.provider} / ${p.model}；仅作估算`
        : "";
    const base: CostRow = { usage, price: p, usd: null, reason: "", long: false, pricedTokens: 0, matchNote };
    if (p?.missingTarget) return { ...base, reason: "绑定的目录价目不存在，请重新绑定" };
    if (!p)
      return {
        ...base,
        reason: !usage.provider
          ? "服务商未记录，且未找到同名模型价目"
          : prices.some((p) => p.source === "custom" && !p.provider && p.model === usage.model)
            ? "旧自定义价格未绑定服务商，请重新保存"
            : "未找到唯一的服务商与模型价目",
      };
    // Older saved DTOs may have no buckets. A single point is safe; aggregated maxima are not.
    const buckets = usage.pricingBuckets?.length
      ? usage.pricingBuckets
      : [{ contextTokens: usage.points === 1 ? usage.maxContextTokens : null, tokens: usage.tokens }];
    const reasons = new Set<string>();
    let sum = 0,
      known = 0,
      pricedTokens = 0,
      long = false;
    for (const bucket of buckets) {
      let context = bucket.contextTokens;
      // Preserve Codex's recorded GPT-5.4 session-level long-context condition.
      if (
        (usage.provider.trim() || p.provider).toLowerCase() === "openai" &&
        usage.model.replace(/^openai\//, "") === "gpt-5.4" &&
        usage.sessionLongContext &&
        context != null
      )
        context = Math.max(context, 272001);
      long ||= p.rates.some((r) => r.aboveTokens > 0 && context != null && context > r.aboveTokens);
      const result = bucketCost(bucket.tokens, context, tierName(usage.serviceTier.toLowerCase()), p);
      if (result.usd == null) reasons.add(result.reason);
      else {
        sum += result.usd;
        known++;
        pricedTokens += bucket.tokens.input + bucket.tokens.output;
      }
    }
    return { ...base, usd: known ? sum : null, reason: [...reasons].join("；"), long, pricedTokens };
  });
}
