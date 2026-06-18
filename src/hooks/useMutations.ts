import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/tauri-commands";
import { notifyConfigChanged } from "@/lib/config-events";
import { queryKeys } from "@/lib/query-client";
import type { GeneralSettingsPayload } from "@/types/settings";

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
    onSuccess: (_d, { tenantId }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
    },
  });
}

export function useEc2StopMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tenantId, instanceId, force }: { tenantId: string; instanceId: string; force: boolean }) =>
      api.stopEc2Instance(tenantId, instanceId, force),
    onSuccess: (_d, { tenantId }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
    },
  });
}

export function useEc2RebootMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tenantId, instanceId }: { tenantId: string; instanceId: string }) =>
      api.rebootEc2Instance(tenantId, instanceId),
    onSuccess: (_d, { tenantId }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.ec2.instances(tenantId) });
    },
  });
}

export function useApplyEnvProfileMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ manager, profileId }: { manager: string; profileId: string }) =>
      api.applyEnvProfile(manager, profileId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.env.config });
      void qc.invalidateQueries({ queryKey: queryKeys.env.states });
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
    mutationFn: ({ profileId, interfaceOverride }: { profileId: string; interfaceOverride: string }) =>
      api.applyNetworkProfile(profileId, interfaceOverride),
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
