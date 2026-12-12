import type {
  PortForwardDraft,
  PortForwardTunnel,
  TunnelDirection,
  TunnelStatus,
  TunnelTab,
} from "@/types/port-forward";

export const LISTEN_ADDRESSES = ["127.0.0.1", "0.0.0.0"] as const;

export interface TunnelFieldErrors {
  name?: string;
  hostAlias?: string;
  listenPort?: string;
  targetHost?: string;
  targetPort?: string;
}

export interface TunnelDirectionMeta {
  flag: "-L" | "-R";
  label: string;
  listenerSide: string;
  targetSide: string;
}

const DIRECTION_META: Record<TunnelDirection, TunnelDirectionMeta> = {
  L: { flag: "-L", label: "本地转发", listenerSide: "本机", targetSide: "服务器" },
  R: { flag: "-R", label: "远程转发", listenerSide: "服务器", targetSide: "本机" },
};

export function directionMeta(direction: TunnelDirection): TunnelDirectionMeta {
  return DIRECTION_META[direction];
}

export const STATUS_META: Record<
  TunnelStatus,
  { label: string; variant: "success" | "warning" | "destructive" | "outline"; dot: string; busy: boolean }
> = {
  stopped: { label: "已停止", variant: "outline", dot: "bg-text-disabled", busy: false },
  connecting: { label: "连接中", variant: "warning", dot: "bg-warning", busy: true },
  running: { label: "运行中", variant: "success", dot: "bg-success", busy: true },
  reconnecting: { label: "重连中", variant: "warning", dot: "bg-warning", busy: true },
  error: { label: "错误", variant: "destructive", dot: "bg-destructive", busy: false },
};

export function isBusy(status: TunnelStatus): boolean {
  return status === "running" || status === "connecting" || status === "reconnecting";
}

export function buildCommand(draft: PortForwardDraft): string {
  const flag = draft.direction === "L" ? "-L" : "-R";
  const spec = `${draft.listenAddress}:${draft.listenPort}:${draft.targetHost}:${draft.targetPort}`;
  return [
    "ssh -N",
    flag,
    spec,
    "-o ExitOnForwardFailure=yes",
    "-o ServerAliveInterval=30",
    "-o ServerAliveCountMax=3",
    "-o BatchMode=yes",
    "-o ConnectTimeout=10",
    draft.hostAlias.trim() || "主机",
  ].join(" ");
}

/** 与后端 validate_draft 同一套规则；重复端口按方向与运行中的隧道比较。 */
export function validateDraft(draft: PortForwardDraft, tunnels: PortForwardTunnel[]): TunnelFieldErrors {
  const errors: TunnelFieldErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "名称不能为空";
  else if (name.length > 48) errors.name = "名称最多 48 个字符";

  const alias = draft.hostAlias.trim();
  if (!alias) errors.hostAlias = "SSH 主机不能为空";
  else if (!/^[\w.@-]+$/.test(alias)) errors.hostAlias = "只能使用字母、数字和 . _ - @";

  if (!Number.isInteger(draft.listenPort) || draft.listenPort < 1 || draft.listenPort > 65535) {
    errors.listenPort = "端口需为 1–65535 的整数";
  } else {
    const clash = tunnels.find(
      (tunnel) =>
        tunnel.id !== draft.id &&
        tunnel.direction === draft.direction &&
        tunnel.status === "running" &&
        tunnel.listenPort === draft.listenPort &&
        (draft.direction === "L" ? tunnel.listenAddress === draft.listenAddress : tunnel.hostAlias === alias),
    );
    if (clash) {
      errors.listenPort =
        draft.direction === "L"
          ? `与「${clash.name}」冲突：本机 ${draft.listenAddress}:${draft.listenPort} 正在被它监听`
          : `与「${clash.name}」冲突：${alias} 上的 ${draft.listenPort} 端口正在被它占用`;
    }
  }

  if (!Number.isInteger(draft.targetPort) || draft.targetPort < 1 || draft.targetPort > 65535) {
    errors.targetPort = "端口需为 1–65535 的整数";
  }

  const target = draft.targetHost.trim();
  if (!target) errors.targetHost = "目标主机不能为空";
  else if (target.length > 255) errors.targetHost = "目标主机过长";
  else if (/\s|:/.test(target)) errors.targetHost = "不能包含空格或冒号";

  return errors;
}

export function hasErrors(errors: TunnelFieldErrors): boolean {
  return Object.keys(errors).length > 0;
}

export function filterByTab(tunnels: PortForwardTunnel[], tab: TunnelTab): PortForwardTunnel[] {
  if (tab === "T") return tunnels.filter((tunnel) => tunnel.ephemeral);
  return tunnels.filter((tunnel) => !tunnel.ephemeral && tunnel.direction === tab);
}

export function runningCount(tunnels: PortForwardTunnel[]): number {
  return tunnels.filter((tunnel) => tunnel.status === "running").length;
}

export function nextFreePort(tunnels: PortForwardTunnel[], direction: TunnelDirection): number {
  const used = new Set(tunnels.filter((tunnel) => tunnel.direction === direction).map((tunnel) => tunnel.listenPort));
  let port = 8080;
  while (used.has(port) && port < 65535) port += 1;
  return port;
}

export function formatDuration(startedAt: number | null, now = Date.now()): string {
  if (!startedAt) return "";
  const minutes = Math.max(0, Math.floor((now - startedAt) / 60000));
  if (minutes < 1) return "刚刚启动";
  if (minutes < 60) return `已运行 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `已运行 ${hours} 小时 ${minutes % 60} 分`;
}

export function draftFromTunnel(tunnel: PortForwardTunnel): PortForwardDraft {
  return {
    id: tunnel.id,
    name: tunnel.name,
    direction: tunnel.direction,
    hostAlias: tunnel.hostAlias,
    listenAddress: tunnel.listenAddress,
    listenPort: tunnel.listenPort,
    targetHost: tunnel.targetHost,
    targetPort: tunnel.targetPort,
    autoReconnect: tunnel.autoReconnect,
    autoStart: tunnel.autoStart,
    ephemeral: tunnel.ephemeral,
  };
}

export function emptyDraft(direction: TunnelDirection, ephemeral: boolean, port: number): PortForwardDraft {
  return {
    name: ephemeral ? "临时隧道" : "新隧道",
    direction,
    hostAlias: "",
    listenAddress: "127.0.0.1",
    listenPort: port,
    targetHost: "localhost",
    targetPort: direction === "R" ? 5173 : 80,
    autoReconnect: true,
    autoStart: false,
    ephemeral,
  };
}

export function sameDraft(a: PortForwardDraft | null, b: PortForwardDraft | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.direction === b.direction &&
    a.hostAlias === b.hostAlias &&
    a.listenAddress === b.listenAddress &&
    a.listenPort === b.listenPort &&
    a.targetHost === b.targetHost &&
    a.targetPort === b.targetPort &&
    a.autoReconnect === b.autoReconnect &&
    a.autoStart === b.autoStart &&
    a.ephemeral === b.ephemeral
  );
}
