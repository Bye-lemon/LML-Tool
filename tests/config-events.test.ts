import { describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { invalidateConfigFeature, LML_CONFIG_CHANGED_EVENT, notifyConfigChanged } from "../src/lib/config-events";
import { queryKeys } from "../src/lib/query-client";

function createMockClient() {
  return {
    invalidateQueries: vi.fn(),
  } as unknown as QueryClient;
}

describe("invalidateConfigFeature", () => {
  it("invalidates ec2 queries", () => {
    const client = createMockClient();
    invalidateConfigFeature(client, "ec2");
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.ec2.tenants });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.settings.general });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.config.file("ec2.toml") });
  });

  it("invalidates env and env-projects together", () => {
    const client = createMockClient();
    invalidateConfigFeature(client, "env-projects");
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.env.config });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.env.states });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.config.file("env-projects.toml") });
  });

  it("invalidates nav queries", () => {
    const client = createMockClient();
    invalidateConfigFeature(client, "nav");
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.nav.links });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.nav.webstack });
  });

  it("invalidates network and proxy net bundle", () => {
    const client = createMockClient();
    invalidateConfigFeature(client, "network");
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.net.networkBundle });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.net.proxyConfig });
  });

  it("refreshes every feature after editing the unified full configuration", () => {
    const client = createMockClient();
    invalidateConfigFeature(client, "full");
    expect(client.invalidateQueries).toHaveBeenCalledWith();
    expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
  });
});

describe("notifyConfigChanged", () => {
  it("invalidates and dispatches custom event", () => {
    const client = createMockClient();
    const handler = vi.fn();
    document.addEventListener(LML_CONFIG_CHANGED_EVENT, handler);
    notifyConfigChanged(client, "proxy");
    expect(handler).toHaveBeenCalledTimes(1);
    expect((handler.mock.calls[0][0] as CustomEvent).detail).toEqual({ featureId: "proxy" });
    document.removeEventListener(LML_CONFIG_CHANGED_EVENT, handler);
  });
});
