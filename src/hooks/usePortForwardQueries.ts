import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import * as api from "@/lib/port-forward-api";
import { queryKeys } from "@/lib/query-client";
import type { PortForwardDraft } from "@/types/port-forward";

/** 列表由后端事件驱动：启动、停止、日志、重连都会触发一次失效。 */
export function usePortForwardsQuery() {
  const client = useQueryClient();

  useEffect(() => {
    let dispose: (() => void) | undefined;
    let cancelled = false;
    void listen(api.PORT_FORWARD_EVENT, () => {
      void client.invalidateQueries({ queryKey: queryKeys.portForward.tunnels });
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
    queryKey: queryKeys.portForward.tunnels,
    queryFn: api.listPortForwards,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

function useInvalidateTunnels() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: queryKeys.portForward.tunnels });
}

export function useSavePortForward() {
  const invalidate = useInvalidateTunnels();
  return useMutation({
    mutationFn: (draft: PortForwardDraft) => api.savePortForward(draft),
    onSuccess: () => invalidate(),
  });
}

export function useTunnelCommand(action: "start" | "stop" | "delete") {
  const invalidate = useInvalidateTunnels();
  return useMutation({
    mutationFn: (id: string) => {
      switch (action) {
        case "start":
          return api.startPortForward(id);
        case "stop":
          return api.stopPortForward(id);
        case "delete":
          return api.deletePortForward(id);
      }
    },
    onSuccess: () => invalidate(),
  });
}

export function useKeepPortForward() {
  const invalidate = useInvalidateTunnels();
  return useMutation({
    mutationFn: (id: string) => api.keepPortForward(id),
    onSuccess: () => invalidate(),
  });
}
