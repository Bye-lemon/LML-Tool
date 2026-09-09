import { QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/tauri-commands";
import { notifyConfigChanged } from "@/lib/config-events";
import { queryKeys } from "@/lib/query-client";
import { recordRecentAction } from "@/lib/toolbox-storage";
import { toast } from "@/lib/toast";
import type { GeneralSettingsPayload } from "@/types/settings";
import type { PortListenerDto, PortLookupDto } from "@/types/ports";
import { trackEc2Operation } from "@/lib/ec2-tracking";

type Ec2InstanceRow = { key: string; id: string; alias: string; type: string; state: string; ip: string };

function patchEc2InstanceState(qc: QueryClient, tenantId: string, instanceId: string, state: string) {
  qc.setQueryData<Ec2InstanceRow[]>(queryKeys.ec2.instances(tenantId), (old) =>
    old?.map((row) => (row.id === instanceId ? { ...row, state } : row)),
  );
}

export function useWriteConfigFileMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, content, featureId }: { name: string; content: string; featureId: string }) =>
      api.writeConfigFile(name, content).then(() => featureId),
    onSuccess: (featureId) => notifyConfigChanged(qc, featureId),
  });
}

export function useEc2StartMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tenantId, instanceId }: { tenantId: string; instanceId: string }) =>
      api.startEc2Instance(tenantId, instanceId),
    onMutate: async ({ tenantId, instanceId }) => {
      await qc.cancelQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
      const previous = qc.getQueryData<Ec2InstanceRow[]>(queryKeys.ec2.instances(tenantId));
      patchEc2InstanceState(qc, tenantId, instanceId, "pending");
      return { previous, tenantId };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.ec2.instances(ctx.tenantId), ctx.previous);
      toast.error("开机失败", String(err));
    },
    onSuccess: (_d, { tenantId, instanceId }) => {
      trackEc2Operation(tenantId, instanceId, "running");
      recordRecentAction({ id: `ec2:start:${instanceId}`, label: `EC2 开机 ${instanceId}` });
    },
    onSettled: (_d, _e, { tenantId }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
    },
  });
}

export function useEc2StopMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tenantId, instanceId, force }: { tenantId: string; instanceId: string; force: boolean }) =>
      api.stopEc2Instance(tenantId, instanceId, force),
    onMutate: async ({ tenantId, instanceId }) => {
      await qc.cancelQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
      const previous = qc.getQueryData<Ec2InstanceRow[]>(queryKeys.ec2.instances(tenantId));
      patchEc2InstanceState(qc, tenantId, instanceId, "stopping");
      return { previous, tenantId };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.ec2.instances(ctx.tenantId), ctx.previous);
      toast.error("关机失败", String(err));
    },
    onSuccess: (_d, { tenantId, instanceId, force }) => {
      trackEc2Operation(tenantId, instanceId, "stopped");
      recordRecentAction({
        id: `ec2:stop:${instanceId}`,
        label: force ? `EC2 强制关机 ${instanceId}` : `EC2 关机 ${instanceId}`,
      });
    },
    onSettled: (_d, _e, { tenantId }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
    },
  });
}

export function useEc2RebootMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tenantId, instanceId }: { tenantId: string; instanceId: string }) =>
      api.rebootEc2Instance(tenantId, instanceId),
    onMutate: async ({ tenantId }) => {
      await qc.cancelQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
    },
    onError: (err) => {
      toast.error("重启失败", String(err));
    },
    onSuccess: (_d, { instanceId }) => {
      recordRecentAction({ id: `ec2:reboot:${instanceId}`, label: `EC2 重启 ${instanceId}` });
    },
    onSettled: (_d, _e, { tenantId }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
    },
  });
}

export function useApplyEnvProfileMutation() {
  const qc = useQueryClient();
  return useMutation({
    // All projects persist their last-applied profile to the same config file.
    scope: { id: "env-profile-write" },
    mutationFn: ({ manager, profileId }: { manager: string; profileId: string }) =>
      api.applyEnvProfile(manager, profileId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.mirrors.scan() });
      void qc.invalidateQueries({ queryKey: ["toolchain", "node"] });
      void qc.invalidateQueries({ queryKey: ["toolchain", "python"] });
      void qc.invalidateQueries({ queryKey: ["toolchain", "bun"] });
      return Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.env.config }),
        qc.invalidateQueries({ queryKey: queryKeys.env.states }),
      ]);
    },
  });
}

export function useApplyProxyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      serverProfileId,
      bypassProfileIds,
      bypassLocal,
    }: {
      serverProfileId: string;
      bypassProfileIds: string[];
      bypassLocal: boolean;
    }) => api.applyProxy(serverProfileId, bypassProfileIds, bypassLocal),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.net.proxyState });
      void qc.invalidateQueries({ queryKey: queryKeys.net.proxyConfig });
    },
  });
}

export function useDisableProxyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.disableProxy(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.net.proxyState });
    },
  });
}

export function useApplyNetworkProfileMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      profileId,
      interfaceOverride,
      expectedPreview,
    }: {
      profileId: string;
      interfaceOverride: string;
      expectedPreview: string;
    }) => api.applyNetworkProfile(profileId, interfaceOverride, expectedPreview),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.net.networkBundle });
      void qc.invalidateQueries({ queryKey: queryKeys.net.proxyState });
    },
  });
}

export function useUpdateGeneralSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cfg: GeneralSettingsPayload) => api.updateGeneralSettings(cfg),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.general });
    },
  });
}

export function useSaveLlmSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cfg: Record<string, unknown>) => api.saveLlmSettings(cfg),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.llm });
    },
  });
}

export function useSaveMcpSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cfg: GeneralSettingsPayload) => api.saveMcpSettingsAndRestart(cfg),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.general });
      void qc.invalidateQueries({ queryKey: queryKeys.settings.mcpCategories });
    },
  });
}

export function useSyncWebstackMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.syncWebstackMirror(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.nav.webstack });
    },
  });
}

export function useSyncAutostartMutation() {
  return useMutation({
    mutationFn: (enable: boolean) => api.syncAutostart(enable),
  });
}

export function useLlmTestMutation() {
  return useMutation({
    mutationFn: (cfg: Record<string, unknown>) => api.llmTestConnection(cfg),
  });
}

export function useGenerateMcpTokenMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.generateMcpAuthToken(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.general });
    },
  });
}

export function useSkillIntegrationMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, action }: { agentId: string; action: "apply" | "remove" }) =>
      action === "apply" ? api.skillIntegrationApply(agentId) : api.skillIntegrationRemove(agentId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.skillIntegration });
    },
  });
}

export function useMcpIntegrationMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, action }: { agentId: string; action: "apply" | "remove" }) =>
      action === "apply" ? api.integrationApply(agentId) : api.integrationRemove(agentId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.mcpIntegration });
    },
  });
}

export function useExportConfigBackupMutation() {
  return useMutation({
    mutationFn: (args: { path: string; password: string; sections: string[] }) => api.exportConfigBackup(args),
  });
}

export function usePreviewConfigBackupMutation() {
  return useMutation({
    mutationFn: (args: { path: string; password: string }) => api.previewConfigBackup(args),
  });
}

export function useImportConfigBackupMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { path: string; password: string; mode: string; sections: string[] }) =>
      api.importConfigBackup(args),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.general });
      void qc.invalidateQueries({ queryKey: queryKeys.settings.llm });
      void qc.invalidateQueries({ queryKey: queryKeys.env.config });
      void qc.invalidateQueries({ queryKey: queryKeys.env.states });
      void qc.invalidateQueries({ queryKey: queryKeys.ec2.tenants });
      void qc.invalidateQueries({ queryKey: queryKeys.net.proxyConfig });
      void qc.invalidateQueries({ queryKey: queryKeys.net.networkBundle });
      void qc.invalidateQueries({ queryKey: queryKeys.nav.links });
      void qc.invalidateQueries({ queryKey: queryKeys.nav.webstack });
    },
  });
}

export function useKillPortProcessMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pid, force, confirmToken }: { pid: number; force: boolean; confirmToken: string }) =>
      api.killPortProcess(pid, force, confirmToken),
    onSuccess: async (_result, { pid }) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: queryKeys.ports.listeners }),
        qc.cancelQueries({ queryKey: ["ports", "lookup"] }),
      ]);
      // Commit the completed command before refreshing; a failed refresh must not
      // leave the terminated process actionable or encourage repeating the command.
      qc.setQueryData<PortListenerDto[]>(queryKeys.ports.listeners, (old) => old?.filter((row) => row.pid !== pid));
      qc.setQueriesData<PortLookupDto>({ queryKey: ["ports", "lookup"] }, (old) => {
        if (!old) return old;
        const listeners = old.listeners.filter((row) => row.pid !== pid);
        return { ...old, listeners, in_use: listeners.length > 0 };
      });
      return Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.ports.listeners }),
        qc.invalidateQueries({ queryKey: ["ports", "lookup"] }),
      ]);
    },
  });
}

export function useGenerateGptImagesMutation() {
  return useMutation({
    mutationFn: (req: api.ImageGenRequestDto) => api.generateGptImages(req),
  });
}

export function useEditGptImagesMutation() {
  return useMutation({
    mutationFn: (req: api.ImageEditRequestDto) => api.editGptImages(req),
  });
}
