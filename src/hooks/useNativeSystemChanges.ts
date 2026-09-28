import { useCallback, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateConfigFeature } from "@/lib/config-events";
import { isTauriRuntime } from "@/lib/tools";
import { useNativeWatch } from "@/hooks/useNativeWatch";

export function useNativeSystemChanges() {
  const queries = useQueryClient();
  const refresh = useCallback(
    (scope: string) => {
      if (scope === "configuration" || scope === "system") invalidateConfigFeature(queries, "full");
      if (scope === "environment" || scope === "system") {
        for (const queryKey of [["env"], ["toolchain"], ["development-workbench"], ["environment-scenes"]])
          void queries.invalidateQueries({ queryKey });
      }
      if (scope === "network" || scope === "system") {
        for (const queryKey of [["net"], ["network-diagnostics"], ["environment-scenes"]])
          void queries.invalidateQueries({ queryKey });
      }
    },
    [queries],
  );
  const watch = useNativeWatch("system", true, refresh);
  useEffect(() => {
    if (watch.ready || !isTauriRuntime()) return;
    const onFocus = () => refresh("system");
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [watch.ready, refresh]);
  return watch.error;
}
