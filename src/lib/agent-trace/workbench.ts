import { invokeCommand } from "@/lib/command-error";

export const TRACE_WORKBENCH_EVENT = "codex-workbench-context";
export const TRACE_VIEWS = ["overview", "timeline", "tokens", "diagnostics", "agents", "raw"] as const;
export function traceView(value: string | null): string {
  return TRACE_VIEWS.includes(value as (typeof TRACE_VIEWS)[number]) ? value! : "timeline";
}
export function workbenchContext(params: URLSearchParams): string {
  const next = new URLSearchParams();
  for (const key of ["session", "turn"]) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  next.set("tab", traceView(params.get("tab")));
  return next.toString();
}
export async function openTraceWorkbench(params: URLSearchParams) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      invokeCommand<void>("open_codex_workbench", { query: workbenchContext(params) }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("打开独立工作台超时。窗口可能仍在创建，请稍后重试；若持续无响应，请重启工具箱。")),
          15000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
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
