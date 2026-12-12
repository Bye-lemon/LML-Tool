import type { Ec2SshBinding, Ec2SshSyncResult } from "@/types/ec2-ssh";

export type BindingState = "unbound" | "synced" | "pending" | "stopped" | "missing";

export function bindingState(
  binding: Ec2SshBinding | undefined,
  row: { state: string; ip: string },
  hostName: string | null,
): BindingState {
  if (!binding) return "unbound";
  if (hostName === null) return "missing";
  if (row.state !== "running" || !row.ip) return "stopped";
  return hostName === row.ip ? "synced" : "pending";
}

export function bindingBadge(state: BindingState): {
  label: string;
  variant: "success" | "warning" | "destructive" | "outline";
} {
  switch (state) {
    case "synced":
      return { label: "已同步", variant: "success" };
    case "pending":
      return { label: "待同步", variant: "warning" };
    case "stopped":
      return { label: "实例已停止", variant: "outline" };
    case "missing":
      return { label: "主机不存在", variant: "destructive" };
    default:
      return { label: "未绑定", variant: "outline" };
  }
}

export function summarizeSync(results: Ec2SshSyncResult[]): string {
  const ok = results.filter((result) => result.ok).length;
  const failed = results.length - ok;
  return failed > 0 ? `同步 ${ok} 条，${failed} 条失败` : `已同步 ${ok} 条`;
}
