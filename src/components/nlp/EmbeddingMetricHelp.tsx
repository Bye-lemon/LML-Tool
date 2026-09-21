import { HelpTooltip } from "@/components/ui/tooltip";
import { EMBEDDING_METRIC_HELP, type EmbeddingMetricKey } from "@/lib/nlp-embedding-metric-help";

export function EmbeddingMetricHelp({
  metric,
  label,
  scope,
}: {
  metric: EmbeddingMetricKey;
  label: string;
  scope?: string;
}) {
  const [meaning, retrieval, interpretation] = EMBEDDING_METRIC_HELP[metric];
  return (
    <HelpTooltip label={`${label}说明`}>
      <span className="block space-y-2">
        <span className="block">
          <strong>含义：</strong>
          {meaning}
        </span>
        <span className="block">
          <strong>检索影响：</strong>
          {retrieval}
        </span>
        <span className="block">
          <strong>解读边界：</strong>
          {interpretation}
        </span>
        {scope && <span className="block border-t pt-2">{scope}</span>}
      </span>
    </HelpTooltip>
  );
}

export function MetricHeading({
  metric,
  children,
  scope,
}: {
  metric: EmbeddingMetricKey;
  children: string;
  scope?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      {children}
      <EmbeddingMetricHelp metric={metric} label={children} scope={scope} />
    </span>
  );
}
