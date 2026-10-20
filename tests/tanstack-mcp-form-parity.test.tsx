import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UnsavedChangesContext } from "@/hooks/useUnsavedChanges";
import McpSettings from "@/pages/settings/McpSettings";

const mocks = vi.hoisted(() => ({
  general: { mcp_enabled: true, mcp_port: 12806, mcp_auth_token: "", mcp_tool_ids: [] as string[] },
  save: vi.fn(),
  read: vi.fn(),
  dirty: vi.fn(),
}));
vi.mock("@/hooks/useQueries", () => ({
  useGeneralSettingsQuery: () => ({ data: mocks.general }),
  useMcpCategoriesQuery: () => ({ data: [] }),
}));
vi.mock("@/hooks/useMutations", () => ({
  useSaveMcpSettingsMutation: () => ({ mutateAsync: mocks.save, isPending: false }),
  useGenerateMcpTokenMutation: () => ({ mutateAsync: vi.fn().mockResolvedValue("test-token"), isPending: false }),
}));
vi.mock("@/lib/tauri-commands", () => ({ getGeneralSettings: mocks.read }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({ ...mocks.general, unrelated: "retained" });
  mocks.save.mockResolvedValue({ token: "" });
});
afterEach(cleanup);

it("hydrates required authentication without marking untouched settings dirty and preserves the saved baseline", async () => {
  render(
    <TooltipProvider>
      <UnsavedChangesContext.Provider value={mocks.dirty}>
        <McpSettings />
      </UnsavedChangesContext.Provider>
    </TooltipProvider>,
  );
  expect(screen.getByRole("switch", { name: "启用 MCP 服务" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "MCP 鉴权（Token）" })).toBeChecked();
  expect(mocks.dirty.mock.lastCall?.[1]).toBe(false);
  const port = screen.getByRole("spinbutton", { name: "端口" });
  fireEvent.change(port, { target: { value: "12807" } });
  expect(mocks.dirty.mock.lastCall?.[1]).toBe(true);
  fireEvent.change(port, { target: { value: "12806" } });
  expect(mocks.dirty.mock.lastCall?.[1]).toBe(false);
  fireEvent.change(port, { target: { value: "12807" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0][0]).toMatchObject({ mcp_enabled: true, mcp_port: 12807, unrelated: "retained" });
  await waitFor(() => expect(mocks.dirty.mock.lastCall?.[1]).toBe(false));
  fireEvent.change(port, { target: { value: "12806" } });
  expect(mocks.dirty.mock.lastCall?.[1]).toBe(true);
  fireEvent.change(port, { target: { value: "12807" } });
  expect(mocks.dirty.mock.lastCall?.[1]).toBe(false);
});
