import { useQuery } from "@tanstack/react-query";
import * as api from "@/lib/tauri-commands";
import { queryKeys, queryPresets } from "@/lib/query-client";
import type { WebstackMirrorPayloadDto } from "@/types/nav";
import type { NavGroupDto } from "@/types/nav";

export function useEc2Tenants() {
  return useQuery({
    queryKey: queryKeys.ec2.tenants,
    queryFn: () => api.loadEc2Config(),
    ...queryPresets.ec2Tenants,
  });
}

export function useEc2Instances(tenantId: string) {
  return useQuery({
    queryKey: queryKeys.ec2.instances(tenantId),
    queryFn: () => api.listEc2Instances(tenantId),
    enabled: !!tenantId,
    ...queryPresets.ec2Instances,
  });
}

export function useGeneralSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.settings.general,
    queryFn: () => api.getGeneralSettings(),
    ...queryPresets.settings,
  });
}

export function useLlmSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.settings.llm,
    queryFn: () => api.getLlmSettings(),
    ...queryPresets.settings,
  });
}

export function useMcpCategoriesQuery() {
  return useQuery({
    queryKey: queryKeys.settings.mcpCategories,
    queryFn: () => api.getMcpToolCategories(),
    ...queryPresets.settings,
  });
}

export function useSkillIntegrationTargetsQuery() {
  return useQuery({
    queryKey: queryKeys.settings.skillIntegration,
    queryFn: () => api.getSkillIntegrationTargets(),
    ...queryPresets.settings,
  });
}

export function useMcpIntegrationTargetsQuery() {
  return useQuery({
    queryKey: queryKeys.settings.mcpIntegration,
    queryFn: () => api.getIntegrationTargets(),
    ...queryPresets.settings,
  });
}

export function useConfigBackupSectionsQuery() {
  return useQuery({
    queryKey: queryKeys.settings.backupSections,
    queryFn: () => api.listConfigBackupSections(),
    ...queryPresets.settings,
  });
}

export function useConfigFileQuery(name: string) {
  return useQuery({
    queryKey: queryKeys.config.file(name),
    queryFn: () => api.readConfigFile(name),
    enabled: !!name,
    staleTime: 0,
    gcTime: 5 * 60_000,
  });
}

export function useConfigDirQuery() {
  return useQuery({
    queryKey: queryKeys.config.dir,
    queryFn: () => api.getConfigDir(),
    ...queryPresets.staticConfig,
  });
}

export function useEnvConfigQuery<T = unknown>() {
  return useQuery<T>({
    queryKey: queryKeys.env.config,
    queryFn: () => api.loadEnvConfig<T>(),
    ...queryPresets.staticConfig,
  });
}

export function useEnvStatesQuery<T = unknown>() {
  return useQuery<T>({
    queryKey: queryKeys.env.states,
    queryFn: () => api.getEnvStates<T>(),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function useProxyConfigQuery() {
  return useQuery({
    queryKey: queryKeys.net.proxyConfig,
    queryFn: () => api.loadProxyConfig(),
    ...queryPresets.staticConfig,
  });
}

export function useProxyStateQuery() {
  return useQuery({
    queryKey: queryKeys.net.proxyState,
    queryFn: () => api.getCurrentProxyState(),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
  });
}

export function useNetworkBundleQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.net.networkBundle,
    queryFn: async () => {
      const [network, interfaces, elevated] = await Promise.all([
        api.loadNetworkConfig(),
        api.listNetworkInterfaces(),
        api.isProcessElevated(),
      ]);
      return { network, interfaces, elevated };
    },
    enabled,
    ...queryPresets.staticConfig,
  });
}

export function useNavLinksQuery() {
  return useQuery({
    queryKey: queryKeys.nav.links,
    queryFn: () => api.loadNavConfig<NavGroupDto[]>(),
    ...queryPresets.staticConfig,
  });
}

export function useWebstackCacheQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.nav.webstack,
    queryFn: () => api.loadWebstackMirrorCache<WebstackMirrorPayloadDto>(),
    enabled,
    ...queryPresets.navMirror,
  });
}
