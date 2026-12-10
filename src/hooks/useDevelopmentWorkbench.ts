import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/development-workbench-api";
import { isDevelopmentOperationActive } from "@/lib/development-workbench";
import { setDesktopTask } from "@/lib/desktop-tasks";
import { isTauriRuntime } from "@/lib/tools-constants";

export const developmentKeys = {
  scan: ["development-workbench", "scan"] as const,
  operations: ["development-workbench", "operations"] as const,
  installations: ["development-workbench", "installations"] as const,
  sources: (directory?: string | null) => ["development-workbench", "sources", directory || ""] as const,
  backups: ["development-workbench", "backups"] as const,
  customSources: ["development-workbench", "custom-sources"] as const,
};
export function useDevelopmentScan() {
  return useQuery({
    queryKey: developmentKeys.scan,
    queryFn: api.scanDevelopmentWorkbench,
    staleTime: 60_000,
    retry: false,
  });
}
/**
 * Reads the cached scan only. Scans spawn dozens of version probes, so the sidebar
 * must not start one; the count appears after the workbench page has run.
 */
export function useDevelopmentIssueCount() {
  const query = useQuery({
    queryKey: developmentKeys.scan,
    queryFn: api.scanDevelopmentWorkbench,
    enabled: false,
    staleTime: 60_000,
    retry: false,
  });
  return query.data?.issues.length ?? 0;
}

export function useDevelopmentOperations() {
  return useQuery({
    queryKey: developmentKeys.operations,
    queryFn: api.listDevelopmentOperations,
    enabled: isTauriRuntime(),
    retry: false,
    refetchInterval: (query) => (query.state.data?.some(isDevelopmentOperationActive) ? 1000 : false),
    refetchIntervalInBackground: true,
  });
}

/** Keep execution visible after route changes; native tasks own their process trees. */
export function useDevelopmentOperationMonitor() {
  const operations = useDevelopmentOperations();
  const client = useQueryClient();
  const seen = useRef(new Map<string, string>());
  useEffect(() => {
    for (const operation of operations.data ?? []) {
      if (seen.current.get(operation.id) === operation.state) continue;
      const previous = seen.current.get(operation.id);
      seen.current.set(operation.id, operation.state);
      setDesktopTask(
        `development-${operation.id}`,
        isDevelopmentOperationActive(operation) ? { state: "running" } : null,
      );
      if (previous && !isDevelopmentOperationActive(operation)) {
        void client.invalidateQueries({ queryKey: developmentKeys.scan });
        void client.invalidateQueries({ queryKey: developmentKeys.installations });
        void client.invalidateQueries({ queryKey: ["development-workbench", "sources"] });
        void client.invalidateQueries({ queryKey: ["toolchain"] });
      }
    }
  }, [operations.data, client]);
}
