import { invalidateQueryKeys, queryKeys } from "@/lib/query-client";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

export const LML_CONFIG_CHANGED_EVENT = "lml-config-changed";

/** 配置写入后：invalidate 相关 Query，并保留 DOM 事件供尚未迁移的监听方使用。 */
export function notifyConfigChanged(queryClient: QueryClient, featureId: string) {
  invalidateConfigFeature(queryClient, featureId);
  document.dispatchEvent(new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: { featureId } }));
}

const environmentKeys = [queryKeys.env.config, queryKeys.env.states];
const networkKeys = [queryKeys.net.proxyConfig, queryKeys.net.proxyState, queryKeys.net.networkBundle];
const featureQueries = new Map<string, readonly QueryKey[]>([
  ["ec2", [queryKeys.ec2.tenants]],
  ["env", environmentKeys],
  ["env-projects", environmentKeys],
  ["nav", [queryKeys.nav.links, queryKeys.nav.webstack]],
  ["network", networkKeys],
  ["proxy", networkKeys],
  ["mirrors", [queryKeys.mirrors.scan(), ["toolchain", "node"], ["toolchain", "python"], ["toolchain", "bun"]]],
  ["image-gen", [queryKeys.settings.imageGenServices]],
]);

export function invalidateConfigFeature(queryClient: QueryClient, featureId: string) {
  if (featureId === "full") {
    // A whole-file TOML edit can change any application section.
    void queryClient.invalidateQueries();
    return;
  }
  invalidateQueryKeys(queryClient, [
    ...(featureQueries.get(featureId) ?? []),
    queryKeys.settings.general,
    queryKeys.config.file(`${featureId}.toml`),
  ]);
}
