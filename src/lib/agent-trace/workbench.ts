export const TRACE_VIEWS = ["overview", "timeline", "tokens", "diagnostics", "agents", "raw"] as const;
export function traceView(value: string | null): string {
  return TRACE_VIEWS.includes(value as (typeof TRACE_VIEWS)[number]) ? value! : "timeline";
}
const LIBRARY_KEY = "lml:codex-trace:library-open";
export function loadTraceLibraryOpen() {
  try {
    return localStorage.getItem(LIBRARY_KEY) !== "false";
  } catch {
    return true;
  }
}
export function saveTraceLibraryOpen(open: boolean) {
  try {
    localStorage.setItem(LIBRARY_KEY, String(open));
  } catch {
    // The control remains usable when browser storage is unavailable.
  }
}
