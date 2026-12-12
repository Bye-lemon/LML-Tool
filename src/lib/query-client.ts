import { QueryClient, type QueryKey } from "@tanstack/react-query";

/** Schedule independent cache refreshes without delaying the completed command. */
export function invalidateQueryKeys(client: QueryClient, keys: readonly QueryKey[]): void {
  for (const queryKey of keys) void client.invalidateQueries({ queryKey });
}

export const queryPresets = {
  /** 设置类：保存前很少变化 */

  settings: { staleTime: 5 * 60_000, gcTime: 30 * 60_000 },

  /** EC2 租户配置 */

  ec2Tenants: { staleTime: 10 * 60_000, gcTime: 60 * 60_000 },

  /** EC2 实例列表：操作后会 invalidate */

  ec2Instances: { staleTime: 60_000, gcTime: 10 * 60_000 },

  /** 本地导航 / 环境 / 网络配置 */

  staticConfig: { staleTime: 5 * 60_000, gcTime: 30 * 60_000 },

  /** webstack 镜像缓存 */

  navMirror: { staleTime: 2 * 60_000, gcTime: 15 * 60_000 },
} as const;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,

      gcTime: 10 * 60_000,

      retry: 1,

      refetchOnWindowFocus: false,

      refetchOnReconnect: true,
    },
  },
});

export const queryKeys = {
  assets: {
    embeddingModels: ["assets", "embedding-models"] as const,
  },
  ec2: {
    tenants: ["ec2", "tenants"] as const,

    instances: (tenantId: string) => ["ec2", "instances", tenantId] as const,
  },

  env: {
    config: ["env", "config"] as const,

    states: ["env", "states"] as const,
  },

  settings: {
    general: ["settings", "general"] as const,

    llm: ["settings", "llm"] as const,

    imageGenServices: ["settings", "image-gen-services"] as const,

    mcpCategories: ["settings", "mcp-categories"] as const,

    skillIntegration: ["settings", "skill-integration"] as const,

    mcpIntegration: ["settings", "mcp-integration"] as const,

    backupSections: ["settings", "backup-sections"] as const,
  },

  config: {
    dir: ["config", "dir"] as const,

    file: (name: string) => ["config", "file", name] as const,
  },

  nav: {
    links: ["nav", "links"] as const,

    webstack: ["nav", "webstack"] as const,
  },

  net: {
    proxyConfig: ["net", "proxy-config"] as const,

    proxyState: ["net", "proxy-state"] as const,

    networkBundle: ["net", "network-bundle"] as const,
  },

  toolchain: {
    node: (projectDir?: string | null) => ["toolchain", "node", projectDir ?? ""] as const,
    python: (projectDir?: string | null) => ["toolchain", "python", projectDir ?? ""] as const,
    bun: (projectDir?: string | null) => ["toolchain", "bun", projectDir ?? ""] as const,
    git: ["toolchain", "git"] as const,
    dev: ["toolchain", "dev"] as const,
  },

  mirrors: {
    scan: (projectDir?: string | null) => ["mirrors", "scan", projectDir ?? ""] as const,
    configStatus: ["mirrors", "config-status"] as const,
    backups: (ecosystem: string) => ["mirrors", "backups", ecosystem] as const,
  },

  ports: {
    listeners: ["ports", "listeners"] as const,
    lookup: (port: number) => ["ports", "lookup", port] as const,
  },

  sshConfig: {
    snapshot: (path?: string | null) => ["ssh-config", "snapshot", path ?? "default"] as const,
  },

  portForward: {
    tunnels: ["port-forward", "tunnels"] as const,
  },
} as const;
