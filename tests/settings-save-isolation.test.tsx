import { TooltipProvider } from "@/components/ui/tooltip";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import GeneralSettings from "@/pages/settings/GeneralSettings";
import NavSyncSettings from "@/pages/settings/NavSyncSettings";
import LlmSettings from "@/pages/settings/LlmSettings";
const mocks = vi.hoisted(() => ({
  general: {
    close_behavior: "to_tray",
    autostart_enabled: false,
    start_minimized: false,
    webstack_mirror_url: "https://example.com/old.yaml",
    webstack_sync_interval_minutes: 10,
    mcp_enabled: true,
    mcp_port: 12806,
  },
  read: vi.fn(),
  save: vi.fn(),
  saveLlm: vi.fn(),
  sync: vi.fn(),
  llmRegistry: {
    active: "default",
    services: {
      default: { label: "默认模型", base_url: "https://example.com/v1", api_key: "", model: "test-model" },
    },
  },
}));
vi.mock("@/components/theme-provider", () => ({ useAppTheme: () => ({ setThemeMode: vi.fn() }) }));
vi.mock("@/app/page-agent", () => ({ disposeHomePageAgent: vi.fn() }));
vi.mock("@/hooks/useQueries", () => ({
  useGeneralSettingsQuery: () => ({ data: mocks.general }),
  useLlmRegistryQuery: () => ({ data: mocks.llmRegistry }),
}));
vi.mock("@/hooks/useMutations", () => ({
  useUpdateGeneralSettingsMutation: () => ({ mutateAsync: mocks.save, isPending: false }),
  useSyncAutostartMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSyncWebstackMutation: () => ({ mutateAsync: mocks.sync, isPending: false }),
  useSaveLlmRegistryMutation: () => ({ mutateAsync: mocks.saveLlm, isPending: false }),
  useLlmTestMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/tauri-commands", () => ({ getGeneralSettings: mocks.read }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({ ...mocks.general, mcp_port: 14000 });
  mocks.save.mockResolvedValue(undefined);
  mocks.saveLlm.mockResolvedValue(undefined);
});
afterEach(cleanup);
it("re-enables and focuses an invalid sync URL without persisting settings", async () => {
  render(
    <TooltipProvider>
      <NavSyncSettings />
    </TooltipProvider>,
  );
  const input = screen.getByLabelText("镜像 URL");
  fireEvent.change(input, { target: { value: "invalid-url" } });
  fireEvent.click(screen.getByRole("button", { name: "保存同步设置" }));
  await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
  await waitFor(() => expect(input).toHaveFocus());
  expect(input).toBeEnabled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it("saves startup preferences without validating or writing an LLM and preserves the latest other sections", async () => {
  render(
    <TooltipProvider>
      <GeneralSettings />
    </TooltipProvider>,
  );
  await userEvent.click(screen.getByRole("radio", { name: /直接退出/ }));
  await userEvent.click(screen.getByRole("button", { name: "保存启动与关闭设置" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save).toHaveBeenCalledWith({ ...mocks.general, mcp_port: 14000, close_behavior: "exit" });
  expect(mocks.saveLlm).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("模型")).not.toBeInTheDocument();
});
it("does not overwrite settings with defaults when reading the latest settings fails", async () => {
  mocks.read.mockRejectedValueOnce(new Error("read unavailable"));
  render(
    <TooltipProvider>
      <GeneralSettings />
    </TooltipProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "保存启动与关闭设置" }));
  await waitFor(() => expect(mocks.read).toHaveBeenCalledOnce());
  expect(mocks.save).not.toHaveBeenCalled();
});
it("saves navigation sync independently and only syncs when explicitly requested", async () => {
  render(
    <TooltipProvider>
      <NavSyncSettings />
    </TooltipProvider>,
  );
  await userEvent.clear(screen.getByLabelText("镜像 URL"));
  await userEvent.type(screen.getByLabelText("镜像 URL"), "https://example.com/new.yaml");
  await userEvent.click(screen.getByRole("button", { name: "保存同步设置" }));
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      ...mocks.general,
      mcp_port: 14000,
      webstack_mirror_url: "https://example.com/new.yaml",
    }),
  );
  expect(screen.getByLabelText("镜像 URL")).toHaveValue("https://example.com/new.yaml");
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(mocks.saveLlm).not.toHaveBeenCalled();
});
it("saves the automation model without writing general settings", async () => {
  render(
    <TooltipProvider>
      <LlmSettings />
    </TooltipProvider>,
  );
  await userEvent.clear(screen.getByLabelText("模型"));
  await userEvent.type(screen.getByLabelText("模型"), "new-model");
  await userEvent.click(screen.getByRole("button", { name: "保存模型配置" }));
  await waitFor(() =>
    expect(mocks.saveLlm).toHaveBeenCalledWith({
      active: "default",
      services: {
        default: { ...mocks.llmRegistry.services.default, model: "new-model" },
      },
    }),
  );
  expect(screen.getByLabelText("模型")).toHaveValue("new-model");
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.read).not.toHaveBeenCalled();
});
