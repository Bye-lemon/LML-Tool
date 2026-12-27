import type { Ec2SshBinding, Ec2SshPreview, Ec2SshSyncResult, SshIpSource } from "@/types/ec2-ssh";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export const EC2_SSH_EVENT = "ec2-ssh-changed";

export function listEc2SshBindings(): Promise<Ec2SshBinding[]> {
  return wrapSpecta(spectaCommands.ec2SshBindings()) as Promise<Ec2SshBinding[]>;
}

export function bindEc2Ssh(input: {
  tenantId: string;
  machineKey: string;
  instanceId: string;
  sshHost: string;
  source: SshIpSource;
  autoSync: boolean;
}): Promise<Ec2SshBinding> {
  return wrapSpecta(
    spectaCommands.ec2SshBind(
      input.tenantId,
      input.machineKey,
      input.instanceId,
      input.sshHost,
      input.source,
      input.autoSync,
    ),
  ) as Promise<Ec2SshBinding>;
}

export function unbindEc2Ssh(tenantId: string, machineKey: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.ec2SshUnbind(tenantId, machineKey));
}

export function previewEc2Ssh(tenantId: string, machineKey: string): Promise<Ec2SshPreview> {
  return wrapSpecta(spectaCommands.ec2SshPreview(tenantId, machineKey));
}

export function syncEc2Ssh(tenantId: string, machineKey: string): Promise<Ec2SshSyncResult> {
  return wrapSpecta(spectaCommands.ec2SshSync(tenantId, machineKey));
}

export function syncAllEc2Ssh(): Promise<Ec2SshSyncResult[]> {
  return wrapSpecta(spectaCommands.ec2SshSyncAll());
}

export function createEc2SshHost(input: {
  host: string;
  hostName: string;
  user: string;
  port?: number;
  identityFile: string;
}): Promise<void> {
  return wrapSpectaVoid(
    spectaCommands.ec2SshCreateHost(input.host, input.hostName, input.user, input.port ?? null, input.identityFile),
  );
}

export function knownHostsStale(ip: string): Promise<boolean> {
  return wrapSpecta(spectaCommands.ec2SshKnownHostsStale(ip));
}

export function cleanKnownHosts(ip: string): Promise<number> {
  return wrapSpecta(spectaCommands.ec2SshKnownHostsClean(ip));
}

export function watchEc2SshAfterStart(tenantId: string, machineKey: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.ec2SshWatchStart(tenantId, machineKey));
}
