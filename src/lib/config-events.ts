import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-client";

export const LML_CONFIG_CHANGED_EVENT = "lml-config-changed";

/** 配置写入后：invalidate 相关 Query，并保留 DOM 事件供尚未迁移的监听方使用。 */
export function notifyConfigChanged(queryClient: QueryClient, featureId: string) {
  invalidateConfigFeature(queryClient, featureId);
  document.dispatchEvent(new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: { featureId } }));
}

export function invalidateConfigFeature(queryClient: QueryClient, featureId: string) {
  if (featureId === "full") {
    // The full TOML editor can modify any application section, including named
    // mirrors, proxy settings, cache directory and project session profiles.
    void queryClient.invalidateQueries();
    return;
  }
  if (featureId === "ec2") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.ec2.tenants });
  }
  if (featureId === "env" || featureId === "env-projects") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.env.config });
    void queryClient.invalidateQueries({ queryKey: queryKeys.env.states });
  }
  if (featureId === "nav") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.nav.links });
    void queryClient.invalidateQueries({ queryKey: queryKeys.nav.webstack });
  }
  if (featureId === "network" || featureId === "proxy") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.net.proxyConfig });
    void queryClient.invalidateQueries({ queryKey: queryKeys.net.proxyState });
    void queryClient.invalidateQueries({ queryKey: queryKeys.net.networkBundle });
  }
  if (featureId === "mirrors") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.mirrors.scan() });
    void queryClient.invalidateQueries({ queryKey: ["toolchain", "node"] });
    void queryClient.invalidateQueries({ queryKey: ["toolchain", "python"] });
    void queryClient.invalidateQueries({ queryKey: ["toolchain", "bun"] });
  }
  if (featureId === "image-gen") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings.imageGenServices });
  }
  void queryClient.invalidateQueries({ queryKey: queryKeys.settings.general });
  if (featureId !== "full") {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.config.file(featureId === "env-projects" ? "env-projects.toml" : `${featureId}.toml`),
    });
  }
}
