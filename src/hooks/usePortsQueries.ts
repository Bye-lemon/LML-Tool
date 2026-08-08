import { useQuery } from "@tanstack/react-query";
import * as api from "@/lib/tauri-commands";
import { queryKeys } from "@/lib/query-client";

export function usePortListenersQuery(options?: { refetchInterval?: number | false }) {
  return useQuery({
    queryKey: queryKeys.ports.listeners,
    queryFn: () => api.listPortListeners(),
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    refetchInterval: options?.refetchInterval,
  });
}

export function usePortLookupQuery(port: number | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.ports.lookup(port ?? 0),
    queryFn: () => api.lookupPort(port!),
    enabled: enabled && port != null && port > 0 && port <= 65535,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
  });
}
