export type TunnelDirection = "L" | "R";

export type TunnelStatus = "stopped" | "connecting" | "running" | "reconnecting" | "error";

export type TunnelLogKind = "info" | "ok" | "warn" | "error";

export interface PortForwardLogEntry {
  at: number;
  kind: TunnelLogKind;
  text: string;
}

/** 一条隧道：配置 + 后端运行时状态。ephemeral 为真时不写盘。 */
export interface PortForwardTunnel {
  id: string;
  name: string;
  direction: TunnelDirection;
  hostAlias: string;
  listenAddress: string;
  listenPort: number;
  targetHost: string;
  targetPort: number;
  ephemeral: boolean;
  autoReconnect: boolean;
  autoStart: boolean;
  status: TunnelStatus;
  message: string | null;
  pid: number | null;
  startedAt: number | null;
  command: string;
  log: PortForwardLogEntry[];
}

/** 新建或编辑时提交给后端的字段；id 缺省表示新建。 */
export interface PortForwardDraft {
  id?: string;
  name: string;
  direction: TunnelDirection;
  hostAlias: string;
  listenAddress: string;
  listenPort: number;
  targetHost: string;
  targetPort: number;
  autoReconnect: boolean;
  autoStart: boolean;
  ephemeral: boolean;
}

export type TunnelTab = "L" | "R" | "T";
