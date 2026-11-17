type Application = { id: string; label: string; note?: string };

export const APPLICATIONS: readonly Application[] = [
  { id: "codex", label: "Codex" },
  {
    id: "workbuddy",
    label: "WorkBuddy",
    note: "WorkBuddy 的 Turn 按用户消息推导；未记录的任务终态保持未知。",
  },
  {
    id: "deepseek-harness",
    label: "AI4SE",
    note: "AI4SE / DSH 使用日志中的 Turn；流式片段和继承历史保留为证据，不重复计入统计。",
  },
  {
    id: "dsh",
    label: "DSH",
    note: "AI4SE / DSH 使用日志中的 Turn；流式片段和继承历史保留为证据，不重复计入统计。",
  },
  {
    id: "claude",
    label: "Claude",
    note: "Claude 的会话日志不含 Token 与费用字段；用量与成本保持未知。",
  },
  {
    id: "opencode",
    label: "OpenCode",
    note: "OpenCode 的会话记在 SQLite 数据库（opencode.db），不产生 JSONL 日志。",
  },
];
export function applicationLabel(id: string) {
  return APPLICATIONS.find((a) => a.id === id)?.label ?? "Codex";
}
export function applicationNote(id: string) {
  return APPLICATIONS.find((a) => a.id === id)?.note;
}
export function applicationFilter(value: string | null) {
  return APPLICATIONS.some((a) => a.id === value) ? value! : "all";
}
