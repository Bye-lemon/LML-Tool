import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import ScenarioEditor from "@/components/scenarios/ScenarioEditor";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
const mocks = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), remove: vi.fn(), run: vi.fn() }));
vi.mock("@/lib/environment-scenes", () => ({ sceneApi: mocks }));
vi.mock("@/lib/tauri-commands", () => ({
  loadEnvConfig: async () => ({
    managers: [{ manager: "mock", label: "Mock env", profiles: [{ profile_id: "p", name: "Mock profile" }] }],
  }),
  loadProxyConfig: async () => ({ server_profiles: [], bypass_profiles: [] }),
  loadNetworkConfig: async () => ({ profiles: [] }),
  listNetworkInterfaces: async () => [],
  getLlmRegistry: async () => ({ active: "", services: {} }),
  getImageGenServices: async () => ({ active: "", services: [] }),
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
  mirrors: [],
  proxy: null,
  network: null,
  triggers: [],
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue({ scenes: [scene] });
  mocks.save.mockResolvedValue(undefined);
  mocks.remove.mockResolvedValue(undefined);
  mocks.run.mockResolvedValue(null);
});
afterEach(cleanup);
function view(onDirtyChange?: (dirty: boolean) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <ConfirmProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ScenarioEditor variant="dialog" mode={{ id: scene.id, name: scene.name }} onDirtyChange={onDirtyChange} />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfirmProvider>,
  );
  return { invalidate };
}
async function ready() {
  const environment = await screen.findByRole("combobox", { name: "环境 · Mock env" });
  await waitFor(() => expect(environment).toBeEnabled());
  return environment;
}
it("loads a saved scene and saves only on explicit click", async () => {
  const { invalidate } = view();
  const environment = await ready();
  expect(mocks.save).not.toHaveBeenCalled();
  await userEvent.click(environment);
  await userEvent.click(screen.getByRole("option", { name: "不修改" }));
  expect(mocks.save).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ ...scene, environment: [] }));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["environment-scenes"] });
});
it("keeps PAC input and draft visible after save failure", async () => {
  view();
  await ready();
  await userEvent.click(screen.getByRole("tab", { name: /代理/ }));
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "启用指定脚本" }));
  await userEvent.type(screen.getByLabelText("脚本地址"), "https://proxy.example/pac");
  mocks.save.mockRejectedValue(new Error("mock save denied"));
  await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("mock save denied");
  expect(screen.getByLabelText("脚本地址")).toHaveValue("https://proxy.example/pac");
});
it("saves PAC independently without changing the manual proxy", async () => {
  view();
  await ready();
  await userEvent.click(screen.getByRole("tab", { name: /代理/ }));
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "启用指定脚本" }));
  expect(screen.getByRole("button", { name: "保存模式配置" })).toBeDisabled();
  await userEvent.type(screen.getByLabelText("脚本地址"), "https://proxy.example/config");
  const saved = { ...scene, setup_script: { enabled: true, url: "https://proxy.example/config" } };
  mocks.list.mockResolvedValue({ scenes: [saved] });
  await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(saved));
  expect(screen.getByLabelText("脚本地址")).toHaveValue("https://proxy.example/config");
  expect(screen.getByRole("combobox", { name: "手动代理" })).toHaveTextContent("不修改");
});
it("supports disabling PAC without selecting a manual profile and returning to keep", async () => {
  view();
  await ready();
  await userEvent.click(screen.getByRole("tab", { name: /代理/ }));
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "关闭" }));
  await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ ...scene, setup_script: { enabled: false, url: "" } }));
  await userEvent.click(screen.getByRole("combobox", { name: "PAC 设置脚本" }));
  await userEvent.click(screen.getByRole("option", { name: "不修改" }));
  await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
  await waitFor(() => expect(mocks.save).toHaveBeenLastCalledWith({ ...scene, setup_script: null }));
});
it("reports unsaved mode edits to the host and clears them after a save", async () => {
  const onDirtyChange = vi.fn();
  view(onDirtyChange);
  const environment = await ready();
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  await userEvent.click(environment);
  await userEvent.click(screen.getByRole("option", { name: "不修改" }));
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
});
it("blocks saving after load failure and permits retry", async () => {
  mocks.list.mockRejectedValueOnce(new Error("mock unreadable configuration"));
  view();
  expect(await screen.findByText("mock unreadable configuration")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "保存模式配置" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await ready();
  expect(screen.getByRole("button", { name: "保存模式配置" })).toBeEnabled();
});
