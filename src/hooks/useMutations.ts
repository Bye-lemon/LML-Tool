import { notifyConfigChanged } from "@/lib/config-events";
import { trackEc2Operation } from "@/lib/ec2-tracking";
import { invalidateQueryKeys, queryKeys } from "@/lib/query-client";
import * as api from "@/lib/tauri-commands";
import { toast } from "@/lib/toast";
import { recordRecentAction } from "@/lib/toolbox-storage";
import type { PortListenerDto, PortLookupDto } from "@/types/ports";
import type { GeneralSettingsPayload } from "@/types/settings";
import { QueryClient, useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";

/** Fire refreshes after a successful command without extending its pending state. */
function useInvalidatingMutation<TData, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  keys: readonly QueryKey[],
) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => invalidateQueryKeys(client, keys) });
}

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
      void qc.invalidateQueries({ queryKey: ["toolchain", "node"] });
      void qc.invalidateQueries({ queryKey: ["toolchain", "python"] });
      void qc.invalidateQueries({ queryKey: ["toolchain", "bun"] });
      void qc.invalidateQueries({ queryKey: ["development-workbench", "sources"] });
      void qc.invalidateQueries({ queryKey: ["development-workbench", "scan"] });
      return Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.env.config }),
        qc.invalidateQueries({ queryKey: queryKeys.env.states }),
      ]);
    },
  });
}

export function useApplyProxyMutation() {
  return useInvalidatingMutation(
    ({
      serverProfileId,
      bypassProfileIds,
      bypassLocal,
      settings,
    }: {
      serverProfileId: string;
      bypassProfileIds: string[];
      bypassLocal: boolean;
      settings?: api.ProxyApplySettings;
    }) => api.applyProxy(serverProfileId, bypassProfileIds, bypassLocal, settings),
    [queryKeys.net.proxyState, queryKeys.net.proxyConfig],
  );
}

export function useDisableProxyMutation() {
  return useInvalidatingMutation(() => api.disableProxy(), [queryKeys.net.proxyState]);
}

export function useApplyNetworkProfileMutation() {
  return useInvalidatingMutation(
    ({
      profileId,
      interfaceOverride,
      expectedPreview,
    }: {
      profileId: string;
      interfaceOverride: string;
      expectedPreview: string;
    }) => api.applyNetworkProfile(profileId, interfaceOverride, expectedPreview),
    [queryKeys.net.networkBundle, queryKeys.net.proxyState],
  );
}

export function useUpdateGeneralSettingsMutation() {
  return useInvalidatingMutation(
    (cfg: GeneralSettingsPayload) => api.updateGeneralSettings(cfg),
    [queryKeys.settings.general],
  );
}

export function useSaveLlmSettingsMutation() {
  return useInvalidatingMutation(
    (cfg: Record<string, unknown>) => api.saveLlmSettings(cfg),
    [queryKeys.settings.llm, queryKeys.settings.llmRegistry, ["voice-provider"]],
  );
}

export function useSaveLlmRegistryMutation() {
  return useInvalidatingMutation(
    (cfg: api.LlmRegistryDto) => api.saveLlmRegistry(cfg),
    [queryKeys.settings.llm, queryKeys.settings.llmRegistry, ["voice-provider"]],
  );
}

export function useSaveVoiceProviderSettingsMutation() {
  return useInvalidatingMutation(
    (cfg: api.VoiceProviderSettingsDto) => api.saveVoiceProviderSettings(cfg),
    [queryKeys.settings.voiceProvider, ["voice-provider", "status"]],
  );
}

export function useTestVoiceProviderMutation() {
  return useMutation({
    mutationFn: (cfg: api.VoiceProviderSettingsDto) => api.testVoiceProviderConnection(cfg),
  });
}

export function useSaveMcpSettingsMutation() {
  return useInvalidatingMutation(
    (cfg: GeneralSettingsPayload) => api.saveMcpSettingsAndRestart(cfg),
    [queryKeys.settings.general, queryKeys.settings.mcpCategories],
  );
}

export function useSyncWebstackMutation() {
  return useInvalidatingMutation(() => api.syncWebstackMirror(), [queryKeys.nav.webstack]);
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
  return useInvalidatingMutation(() => api.generateMcpAuthToken(), [queryKeys.settings.general]);
}

export function useSkillIntegrationMutation() {
  return useInvalidatingMutation(
    ({ agentId, action }: { agentId: string; action: "apply" | "remove" }) =>
      action === "apply" ? api.skillIntegrationApply(agentId) : api.skillIntegrationRemove(agentId),
    [queryKeys.settings.skillIntegration],
  );
}

export function useMcpIntegrationMutation() {
  return useInvalidatingMutation(
    ({ agentId, action }: { agentId: string; action: "apply" | "remove" }) =>
      action === "apply" ? api.integrationApply(agentId) : api.integrationRemove(agentId),
    [queryKeys.settings.mcpIntegration],
  );
}

export function useExportConfigBackupMutation() {
  return useMutation({
    mutationFn: (args: {
      path: string;
      password: string;
      sections: string[];
      frontend_prefs?: Record<string, string>;
    }) => api.exportConfigBackup(args),
  });
}

export function usePreviewConfigBackupMutation() {
  return useMutation({
    mutationFn: (args: { path: string; password: string }) => api.previewConfigBackup(args),
  });
}

export function useImportConfigBackupMutation() {
  return useInvalidatingMutation(
    (args: { path: string; password: string; mode: string; sections: string[] }) => api.importConfigBackup(args),
    [
      queryKeys.settings.general,
      queryKeys.settings.llm,
      queryKeys.env.config,
      queryKeys.env.states,
      queryKeys.ec2.tenants,
      queryKeys.net.proxyConfig,
      queryKeys.net.networkBundle,
      queryKeys.nav.links,
      queryKeys.nav.webstack,
    ],
  );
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
