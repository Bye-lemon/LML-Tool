import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import EnvironmentScenesPanel from "@/components/env/EnvironmentScenesPanel";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
const mocks = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), remove: vi.fn(), preview: vi.fn(), apply: vi.fn() }));
vi.mock("@/lib/environment-scenes", () => ({ sceneApi: mocks }));
vi.mock("@/lib/tauri-commands", () => ({
  loadEnvConfig: async () => ({
    managers: [{ manager: "mock", label: "Mock env", profiles: [{ profile_id: "p", name: "Mock profile" }] }],
  }),
  loadProxyConfig: async () => ({ server_profiles: [], bypass_profiles: [] }),
  loadNetworkConfig: async () => ({ profiles: [] }),
  listNetworkInterfaces: async () => [],
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: () => {
    throw new Error("Native invocation forbidden");
  },
}));
const scene = {
  id: "mock-scene",
  name: "Mock 场景",
  environment: [{ manager: "mock", profile_id: "p" }],
  proxy: null,
  network: null,
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue({ scenes: [scene] });
  mocks.save.mockResolvedValue(undefined);
  mocks.preview.mockResolvedValue({
    name: scene.name,
    token: "mock-one-shot",
    expires_in_seconds: 120,
    items: [{ label: "Mock env", before: "Mock before", after: "Mock after" }],
  });
  mocks.apply.mockResolvedValue({
    success: true,
    steps: [{ label: "Mock env", status: "applied", message: "Mock applied" }],
  });
});
afterEach(cleanup);
function view() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <ConfirmProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EnvironmentScenesPanel />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfirmProvider>,
  );
  return { invalidate };
}
async function selectScene() {
  await userEvent.click(await screen.findByRole("button", { name: /^Mock 场景$/ }));
}
it("loads and edits without applying; cancelled preview never writes", async () => {
  view();
  await selectScene();
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.apply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText("当前：Mock before")).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("consumes the preview token once and refreshes affected cached states", async () => {
  const { invalidate } = view();
  await selectScene();
  await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
  await userEvent.click(await screen.findByRole("button", { name: "确认应用" }));
  await screen.findByText("场景已应用");
  expect(mocks.apply).toHaveBeenCalledExactlyOnceWith("mock-one-shot");
  expect(invalidate).toHaveBeenCalledTimes(3);
});
it("keeps recovery failures visible instead of declaring the whole scene applied", async () => {
  mocks.apply.mockResolvedValue({
    success: false,
    steps: [
      { label: "网络", status: "failed", message: "mock DNS failed" },
      { label: "环境", status: "restore_failed", message: "mock restoration denied" },
    ],
  });
  view();
  await selectScene();
  await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
  await userEvent.click(await screen.findByRole("button", { name: "确认应用" }));
  await screen.findByText("场景未完整应用，请核实各步骤结果");
  expect(screen.getByText(/mock restoration denied/)).toBeInTheDocument();
  expect(screen.queryByText("场景已应用")).not.toBeInTheDocument();
});
it("rejects changed or expired previews visibly and requires another preview", async () => {
  mocks.apply.mockRejectedValue(new Error("配置已变化，请重新预览"));
  view();
  await selectScene();
  await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
  await userEvent.click(await screen.findByRole("button", { name: "确认应用" }));
  await screen.findByText("配置已变化，请重新预览");
  expect(screen.queryByRole("button", { name: "确认应用" })).not.toBeInTheDocument();
  expect(mocks.apply).toHaveBeenCalledOnce();
});
it("saves only on explicit click and reports write failure", async () => {
  mocks.save.mockRejectedValue(new Error("mock disk full"));
  view();
  await selectScene();
  fireEvent.change(screen.getByLabelText("场景名称"), { target: { value: "edited" } });
  expect(mocks.save).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "保存场景" }));
  await screen.findByText("mock disk full");
  expect(mocks.save).toHaveBeenCalledWith({ ...scene, name: "edited" });
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("does not delete a saved scene when removal confirmation is cancelled", async () => {
  view();
  await userEvent.click(await screen.findByRole("button", { name: "删除场景 Mock 场景" }));
  await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "取消" }));
  expect(mocks.remove).not.toHaveBeenCalled();
});
it("blocks actions after initialization failure and permits retry", async () => {
  mocks.list.mockRejectedValueOnce(new Error("mock unreadable configuration"));
  view();
  await screen.findByText("mock unreadable configuration");
  expect(screen.getByRole("button", { name: "预览变更" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "预览变更" })).toBeEnabled());
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("saves PAC independently and rereads the saved mode without changing manual proxy", async () => {
  view();
  await selectScene();
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "启用指定脚本" }));
  expect(screen.getByRole("button", { name: "保存场景" })).toBeDisabled();
  await userEvent.type(screen.getByLabelText("脚本地址"), "https://proxy.example/config");
  const saved = { ...scene, setup_script: { enabled: true, url: "https://proxy.example/config" } };
  mocks.list.mockResolvedValue({ scenes: [saved] });
  await userEvent.click(screen.getByRole("button", { name: "保存场景" }));
  await screen.findByText("场景已保存");
  expect(mocks.save).toHaveBeenCalledWith(saved);
  await selectScene();
  expect(screen.getByLabelText("脚本地址")).toHaveValue("https://proxy.example/config");
  await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
  expect(mocks.preview).toHaveBeenCalledWith(saved);
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("keeps PAC input and draft visible after save failure", async () => {
  view();
  await selectScene();
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "启用指定脚本" }));
  await userEvent.type(screen.getByLabelText("脚本地址"), "https://proxy.example/pac");
  mocks.save.mockRejectedValue(new Error("mock save denied"));
  await userEvent.click(screen.getByRole("button", { name: "保存场景" }));
  await screen.findByText("mock save denied");
  expect(screen.getByLabelText("脚本地址")).toHaveValue("https://proxy.example/pac");
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("supports disabling PAC without selecting a manual profile and returning to keep", async () => {
  view();
  await selectScene();
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "关闭" }));
  await userEvent.click(screen.getByRole("button", { name: "保存场景" }));
  expect(mocks.save).toHaveBeenCalledWith({ ...scene, setup_script: { enabled: false, url: "" } });
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "不修改" }));
  await userEvent.click(screen.getByRole("button", { name: "保存场景" }));
  expect(mocks.save).toHaveBeenLastCalledWith({ ...scene, setup_script: null });
});
it("reports unsaved mode edits to the host and clears them after a save", async () => {
  const onDirtyChange = vi.fn();
  render(
    <ConfirmProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <EnvironmentScenesPanel mode={{ id: scene.id, name: scene.name }} onDirtyChange={onDirtyChange} />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfirmProvider>,
  );
  const environment = await screen.findByRole("combobox", { name: "环境 · Mock env" });
  await waitFor(() => expect(environment).toBeEnabled());
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  await userEvent.click(environment);
  await userEvent.click(screen.getByRole("option", { name: "不修改" }));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
});
