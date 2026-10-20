import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useApplyProxyMutation } from "@/hooks/useMutations";
import { queryKeys } from "@/lib/query-client";

const apply = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tauri-commands", () => ({ applyProxy: apply }));
let client: QueryClient;
beforeEach(() => {
  apply.mockReset();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
});
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const request = { serverProfileId: "local", bypassProfileIds: ["lan"], bypassLocal: true };

it("refreshes both proxy caches after success without awaiting the refreshes", async () => {
  apply.mockResolvedValue("applied");
  const refresh = vi.spyOn(client, "invalidateQueries").mockImplementation(() => new Promise(() => {}));
  const { result } = renderHook(useApplyProxyMutation, { wrapper });
  await act(async () => {
    expect(await result.current.mutateAsync(request)).toBe("applied");
  });
  expect(apply).toHaveBeenCalledWith("local", ["lan"], true, undefined);
  expect(refresh.mock.calls).toEqual([
    [{ queryKey: queryKeys.net.proxyState }],
    [{ queryKey: queryKeys.net.proxyConfig }],
  ]);
});

it("forwards independent proxy section settings to the command", async () => {
  apply.mockResolvedValue("applied");
  const settings = {
    enabled: true,
    use_setup_script: true,
    setup_script_url: "https://proxy.example/config",
    apply_manual: false,
    apply_setup_script: true,
  };
  const { result } = renderHook(useApplyProxyMutation, { wrapper });
  await act(async () => {
    await result.current.mutateAsync({ ...request, settings });
  });
  expect(apply).toHaveBeenCalledWith("local", ["lan"], true, settings);
});

it("keeps command failures visible and leaves the caches untouched", async () => {
  apply.mockRejectedValue(new Error("configuration changed"));
  const refresh = vi.spyOn(client, "invalidateQueries");
  const { result } = renderHook(useApplyProxyMutation, { wrapper });
  await act(async () => {
    await expect(result.current.mutateAsync(request)).rejects.toThrow("configuration changed");
  });
  expect(refresh).not.toHaveBeenCalled();
});
