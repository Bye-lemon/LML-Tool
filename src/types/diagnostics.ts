export interface RemoteListener {
  protocol: string;
  address: string;
  port: number;
  process: string;
  pid: number | null;
}

export interface RemoteContainer {
  name: string;
  image: string;
  status: string;
  ports: string;
}

export interface RemoteDisk {
  filesystem: string;
  size: string;
  used: string;
  avail: string;
  usePercent: string;
  mount: string;
}

export interface RemoteDiagnostics {
  hostAlias: string;
  fetchedAt: number;
  platform: string | null;
  durationMs: number;
  listeners: RemoteListener[];
  containers: RemoteContainer[];
  disks: RemoteDisk[];
  problems: string[];
}
