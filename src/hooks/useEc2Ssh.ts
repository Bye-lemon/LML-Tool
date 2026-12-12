import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import * as api from "@/lib/ec2-ssh-api";
import { queryKeys } from "@/lib/query-client";
import type { SshIpSource } from "@/types/ec2-ssh";

const KEY = ["ec2-ssh", "bindings"] as const;

export function useEc2SshBindings() {
  const client = useQueryClient();
  useEffect(() => {
    let dispose: (() => void) | undefined;
    let cancelled = false;
    void listen(api.EC2_SSH_EVENT, () => {
      void client.invalidateQueries({ queryKey: KEY });
    })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else dispose = unlisten;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [client]);
  return useQuery({
    queryKey: KEY,
    queryFn: api.listEc2SshBindings,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 5_000,
  });
}

function useInvalidate() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: KEY });
    void client.invalidateQueries({ queryKey: queryKeys.sshConfig.snapshot(null) });
  };
}

export function useBindEc2Ssh() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: {
      tenantId: string;
      machineKey: string;
      instanceId: string;
      sshHost: string;
      source: SshIpSource;
      autoSync: boolean;
    }) => api.bindEc2Ssh(input),
    onSuccess: () => invalidate(),
  });
}

export function useUnbindEc2Ssh() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { tenantId: string; machineKey: string }) => api.unbindEc2Ssh(input.tenantId, input.machineKey),
    onSuccess: () => invalidate(),
  });
}

export function useSyncEc2Ssh() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { tenantId: string; machineKey: string }) => api.syncEc2Ssh(input.tenantId, input.machineKey),
    onSuccess: () => invalidate(),
  });
}

export function useSyncAllEc2Ssh() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.syncAllEc2Ssh(),
    onSuccess: () => invalidate(),
  });
}

export function useCreateEc2SshHost() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: api.createEc2SshHost,
    onSuccess: () => invalidate(),
  });
}

export function useEc2SshPreview(tenantId: string, machineKey: string, enabled: boolean) {
  return useQuery({
    queryKey: ["ec2-ssh", "preview", tenantId, machineKey] as const,
    queryFn: () => api.previewEc2Ssh(tenantId, machineKey),
    enabled: enabled && Boolean(tenantId) && Boolean(machineKey),
    retry: false,
    staleTime: 0,
  });
}
