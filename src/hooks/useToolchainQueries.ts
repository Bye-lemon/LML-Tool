import { useQuery } from "@tanstack/react-query";
import * as api from "@/lib/tauri-commands";
import { queryKeys } from "@/lib/query-client";

export function useNodeEcosystemQuery(projectDir?: string | null) {
  return useQuery({
    queryKey: queryKeys.toolchain.node(projectDir),
    queryFn: () => api.detectNodeEcosystem(projectDir),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function usePythonEcosystemQuery(projectDir?: string | null) {
  return useQuery({
    queryKey: queryKeys.toolchain.python(projectDir),
    queryFn: () => api.detectPythonEcosystem(projectDir),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function useBunEcosystemQuery(projectDir?: string | null) {
  return useQuery({
    queryKey: queryKeys.toolchain.bun(projectDir),
    queryFn: () => api.detectBunEcosystem(projectDir),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function useDevEnvironmentQuery() {
  return useQuery({
    queryKey: queryKeys.toolchain.dev,
    queryFn: () => api.detectDevEnvironment(),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function useGitEcosystemQuery() {
  return useQuery({
    queryKey: queryKeys.toolchain.git,
    queryFn: () => api.detectGitEcosystem(),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}
