import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { LML_CONFIG_CHANGED_EVENT } from "../src/lib/config-events";
import { queryKeys } from "../src/lib/query-client";
import { useConfigChangeInvalidation } from "../src/hooks/useConfigChangeListener";

describe("useConfigChangeInvalidation", () => {
  it("invalidates queries when config changed event fires", () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    renderHook(() => useConfigChangeInvalidation(), { wrapper });

    act(() => {
      document.dispatchEvent(new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: { featureId: "ec2" } }));
    });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.ec2.tenants });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.settings.general });
  });

  it("ignores events without feature id", () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    renderHook(() => useConfigChangeInvalidation(), { wrapper });

    act(() => {
      document.dispatchEvent(new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: {} }));
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});
