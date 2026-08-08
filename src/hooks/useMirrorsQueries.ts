import { useQuery } from "@tanstack/react-query";
import * as api from "@/lib/tauri-commands";
import { queryKeys, queryPresets } from "@/lib/query-client";

export function useMirrorsScanQuery(projectDir?: string | null) {
  return useQuery({
    queryKey: queryKeys.mirrors.scan(projectDir),
    queryFn: () => api.scanAllMirrors(projectDir),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function useMirrorBackupsQuery(ecosystem: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.mirrors.backups(ecosystem),
    queryFn: () => api.listMirrorBackups(ecosystem),
    enabled: enabled && !!ecosystem,
    ...queryPresets.staticConfig,
  });
}

export function useMirrorsConfigStatusQuery() {
  return useQuery({
    queryKey: queryKeys.mirrors.configStatus,
    queryFn: () => api.getMirrorsConfigStatus(),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}
