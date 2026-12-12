import { useQuery } from "@tanstack/react-query";
import { runDiagnostics } from "@/lib/diagnostics-api";

export function useDiagnostics(alias: string, enabled: boolean) {
  return useQuery({
    queryKey: ["diagnostics", alias] as const,
    queryFn: () => runDiagnostics(alias),
    enabled: enabled && Boolean(alias),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}
