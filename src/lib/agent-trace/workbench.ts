export const TRACE_VIEWS = ["overview", "timeline", "resources", "tokens", "diagnostics", "agents", "raw"] as const;
export function traceView(value: string | null): string {
  return TRACE_VIEWS.includes(value as (typeof TRACE_VIEWS)[number]) ? value! : "timeline";
}
