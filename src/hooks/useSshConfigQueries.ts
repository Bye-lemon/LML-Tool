import { useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/ssh-config-api";
import { queryKeys } from "@/lib/query-client";

export function useSshConfigQuery(path: string | null) {
  return useQuery({
    queryKey: queryKeys.sshConfig.snapshot(path),
    queryFn: () => api.loadSshConfig(path),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60_000,
    retry: false,
  });
}

export function useSaveSshConfigMutation() {
  return useMutation({
    mutationFn: (input: { path: string | null; content: string; expectedRevision: string; force: boolean }) =>
      api.saveSshConfig(input.path, input.content, input.expectedRevision, input.force),
  });
}
