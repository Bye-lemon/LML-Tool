import { invokeCommand } from "@/lib/command-error";
import type { Ec2SshBinding, Ec2SshPreview, Ec2SshSyncResult, SshIpSource } from "@/types/ec2-ssh";

export const EC2_SSH_EVENT = "ec2-ssh-changed";

export function listEc2SshBindings(): Promise<Ec2SshBinding[]> {
  return invokeCommand<Ec2SshBinding[]>("ec2_ssh_bindings");
}

export function bindEc2Ssh(input: {
  tenantId: string;
  machineKey: string;
  instanceId: string;
  sshHost: string;
  source: SshIpSource;
  autoSync: boolean;
}): Promise<Ec2SshBinding> {
  return invokeCommand<Ec2SshBinding>("ec2_ssh_bind", {
    tenantId: input.tenantId,
    machineKey: input.machineKey,
    instanceId: input.instanceId,
    sshHost: input.sshHost,
    source: input.source,
    autoSync: input.autoSync,
  });
}

export function unbindEc2Ssh(tenantId: string, machineKey: string): Promise<void> {
  return invokeCommand<void>("ec2_ssh_unbind", { tenantId, machineKey });
}

export function previewEc2Ssh(tenantId: string, machineKey: string): Promise<Ec2SshPreview> {
  return invokeCommand<Ec2SshPreview>("ec2_ssh_preview", { tenantId, machineKey });
}

export function syncEc2Ssh(tenantId: string, machineKey: string): Promise<Ec2SshSyncResult> {
  return invokeCommand<Ec2SshSyncResult>("ec2_ssh_sync", { tenantId, machineKey });
}

export function syncAllEc2Ssh(): Promise<Ec2SshSyncResult[]> {
  return invokeCommand<Ec2SshSyncResult[]>("ec2_ssh_sync_all");
}

export function createEc2SshHost(input: {
  host: string;
  hostName: string;
  user: string;
  port?: number;
  identityFile: string;
}): Promise<void> {
  return invokeCommand<void>("ec2_ssh_create_host", {
    host: input.host,
    hostName: input.hostName,
    user: input.user,
    port: input.port,
    identityFile: input.identityFile,
  });
}

export function knownHostsStale(ip: string): Promise<boolean> {
  return invokeCommand<boolean>("ec2_ssh_known_hosts_stale", { ip });
}

export function cleanKnownHosts(ip: string): Promise<number> {
  return invokeCommand<number>("ec2_ssh_known_hosts_clean", { ip });
}

export function watchEc2SshAfterStart(tenantId: string, machineKey: string): Promise<void> {
  return invokeCommand<void>("ec2_ssh_watch_start", { tenantId, machineKey });
}
