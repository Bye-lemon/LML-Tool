export const APPLICATIONS = [
  { id: "codex", label: "Codex" },
  { id: "workbuddy", label: "WorkBuddy" },
  { id: "deepseek-harness", label: "AI4SE" },
  { id: "dsh", label: "DSH" },
] as const;
export function applicationLabel(id: string) {
  return APPLICATIONS.find((a) => a.id === id)?.label ?? "Codex";
}
export function applicationFilter(value: string | null) {
  return APPLICATIONS.some((a) => a.id === value) ? value! : "all";
}
