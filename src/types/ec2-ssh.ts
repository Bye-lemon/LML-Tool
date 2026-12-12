export type SshIpSource = "public" | "private";

export interface Ec2SshBinding {
  tenantId: string;
  machineKey: string;
  instanceId: string;
  sshHost: string;
  source: SshIpSource;
  autoSync: boolean;
  lastIp: string;
  lastSyncedAt: number;
}

export interface Ec2SshPreview {
  sshHost: string;
  currentIp: string;
  hostName: string | null;
  inSync: boolean;
}

export interface Ec2SshSyncResult {
  sshHost: string;
  ok: boolean;
  ip: string;
  message: string;
  oldIp: string | null;
  knownHostsStale: boolean;
  knownHostsHashed: boolean;
}
