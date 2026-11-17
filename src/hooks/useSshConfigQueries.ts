import { useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/ssh-config-api";
import { queryKeys } from "@/lib/query-client";

export function useSshConfigQuery() {
  return useQuery({
    queryKey: queryKeys.sshConfig.snapshot,
    queryFn: api.loadSshConfig,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60_000,
    retry: false,
  });
}

export function useSaveSshConfigMutation() {
  return useMutation({
    mutationFn: (input: { content: string; expectedRevision: string; force: boolean }) =>
      api.saveSshConfig(input.content, input.expectedRevision, input.force),
  });
}
