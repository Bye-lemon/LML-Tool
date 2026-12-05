import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  delete (document as Document & { modelContext?: unknown }).modelContext;
});

it("registers snapshot, query and act through WebMCP when the browser supports it", async () => {
  const registerTool = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(document, "modelContext", {
    configurable: true,
    value: { registerTool },
  });
  vi.resetModules();

  const { unregisterUiAgentTools } = await import("@/agent");
  expect(registerTool).toHaveBeenCalledTimes(3);
  expect(registerTool.mock.calls.map(([tool]) => tool.name).sort()).toEqual(["act", "query", "snapshot"]);
  unregisterUiAgentTools();
});
