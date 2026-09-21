import { EmbeddingMetricHelp } from "./EmbeddingMetricHelp";
import type { EmbeddingMetricKey } from "@/lib/nlp-embedding-metric-help";

export function Metric({
  label,
  value,
  percent: asPercent = false,
  help,
  metric,
}: {
  label: string;
  value: number | null | undefined;
  percent?: boolean;
  help?: string;
  metric: EmbeddingMetricKey;
}) {
  return (
    <div className="bg-card min-w-0 rounded-md border p-3">
      <div className="text-muted-foreground flex items-center gap-1 text-xs">
        {label}
        <EmbeddingMetricHelp metric={metric} label={label} scope={help} />
      </div>
      <p className="mt-1 font-mono text-lg tabular-nums">
        {value == null
          ? "不适用"
          : asPercent
            ? `${(value * 100).toFixed(1)}%`
            : Number.isInteger(value)
              ? value.toLocaleString()
              : value.toFixed(4)}
      </p>
    </div>
  );
}
