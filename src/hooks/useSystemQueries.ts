import { useQuery } from "@tanstack/react-query";
import { getCredentialStatus, getHealthStatus, listOperationLogs } from "@/lib/tauri-commands";

export function useHealthStatusQuery() {
  return useQuery({
    queryKey: ["health-status"],
    queryFn: getHealthStatus,
    staleTime: 30_000,
  });
}

export function useOperationLogsQuery(limit = 100) {
  return useQuery({
    queryKey: ["operation-logs", limit],
    queryFn: () => listOperationLogs(limit),
    staleTime: 10_000,
  });
}

export function useCredentialStatusQuery() {
  return useQuery({
    queryKey: ["credential-status"],
    queryFn: getCredentialStatus,
    staleTime: 60_000,
  });
}
