import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/pages/HomePage";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  run: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn(),
  publicIp: vi.fn(),
}));
const notifications = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/environment-scenes", () => ({ sceneApi: mocks }));
vi.mock("@/lib/toast", () => ({ toast: notifications }));
vi.mock("@/lib/tauri-commands", () => ({
  getPublicIpInfo: mocks.publicIp,
  getNetworkInterfaceDetails: async () => [
    { name: "Ethernet", ipv4: ["192.0.2.10"], dns: ["192.0.2.1"], status: "Up" },
  ],
  getCurrentProxyState: async () => ({ enabled: false, server: "", proxy_override: "" }),
  getEnvStates: async () => [{ manager: "sdk", matched_profile_id: "office" }],
  loadEnvConfig: async () => ({
    managers: [{ manager: "sdk", label: "SDK", profiles: [{ profile_id: "office", name: "公司配置" }] }],
  }),
  loadProxyConfig: async () => ({ server_profiles: [], bypass_profiles: [] }),
  loadNetworkConfig: async () => ({ profiles: [{ profile_id: "dhcp", name: "自动获取" }] }),
  listNetworkInterfaces: async () => ["Ethernet"],
  openUrl: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: () => {
    throw new Error("Native writes forbidden in tests");
  },
}));
const work = {
  id: "workbench-work",
  name: "工作模式",
  environment: [{ manager: "sdk", profile_id: "office" }],
  mirrors: [],
  proxy: null,
  network: null,
};
beforeAll(async () => {
  // Load the real lazy editor before measuring interaction waits.
  await import("@/components/scenarios/ScenarioEditor");
}, 60_000);
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  HTMLElement.prototype.setPointerCapture ??= () => {};
  HTMLElement.prototype.releasePointerCapture ??= () => {};
  HTMLElement.prototype.scrollIntoView ??= () => {};
  mocks.list.mockResolvedValue({ scenes: [work] });
  mocks.run.mockResolvedValue(null);
  mocks.publicIp.mockResolvedValue({ ip: "8.8.8.8", country: "美国", region: "加利福尼亚州", city: "山景城" });
  mocks.preview.mockResolvedValue({
    name: "工作模式",
    token: "bound-mode",
    expires_in_seconds: 120,
    one_click_ready: false,
    items: [{ label: "用户环境变量", before: "当前配置", after: "公司配置" }],
  });
  mocks.apply.mockResolvedValue({
    success: true,
    steps: [{ label: "环境变量", status: "applied", message: "已读回确认" }],
  });
  mocks.save.mockResolvedValue(undefined);
});
afterEach(cleanup);
function mount() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <MemoryRouter>
        <TooltipProvider>
          <ConfirmProvider>
            <HomePage />
          </ConfirmProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
async function openModeEditor() {
  await userEvent.click(await screen.findByRole("button", { name: "配置居家模式" }));
  const dialog = await screen.findByRole("dialog", { name: "配置居家模式" });
  const environment = await within(dialog).findByRole("combobox", { name: "环境 · SDK" });
  await waitFor(() => expect(environment).toBeEnabled());
  return dialog;
}
describe("daily workbench and mode switching", () => {
  it("shows public IP and location alongside the clock and refreshes on demand", async () => {
    mount();
    expect(await screen.findByText("8.8.8.8")).toBeInTheDocument();
    expect(screen.getByText("美国 · 加利福尼亚州 · 山景城")).toBeInTheDocument();
    mocks.publicIp.mockResolvedValue({ ip: "1.1.1.1", country: "澳大利亚", region: "", city: "" });
    await userEvent.click(screen.getByRole("button", { name: "刷新工作台" }));
    expect(await screen.findByText("1.1.1.1")).toBeInTheDocument();
    expect(screen.queryByText("8.8.8.8")).not.toBeInTheDocument();
  });
  it("shows lookup failure and recovers with workbench refresh", async () => {
    mocks.publicIp.mockRejectedValue(new Error("timeout"));
    mount();
    expect(await screen.findByText("公网 IP 查询失败")).toBeInTheDocument();
    mocks.publicIp.mockResolvedValue({ ip: "1.1.1.1", country: "", region: "", city: "" });
    await userEvent.click(screen.getByRole("button", { name: "刷新工作台" }));
    expect(await screen.findByText("1.1.1.1")).toBeInTheDocument();
    expect(screen.getByText("归属地未知")).toBeInTheDocument();
  });
  it("keeps the previous IP with an explicit stale-result message when refresh fails", async () => {
    mount();
    await screen.findByText("8.8.8.8");
    mocks.publicIp.mockRejectedValue(new Error("timeout"));
    await userEvent.click(screen.getByRole("button", { name: "刷新工作台" }));
    expect(await screen.findByText("更新失败 · 显示上次结果")).toBeInTheDocument();
    expect(screen.getByText("8.8.8.8")).toBeInTheDocument();
  });
  it("shows actual summaries and two modes without starting configuration changes", async () => {
    mount();
    expect(await screen.findByText(/192.0.2.10/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "工作台" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "居家模式" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "搜索工具" })).not.toBeInTheDocument();
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("keeps loading and successful unconfigured modes distinct", async () => {
    let resolveScenes!: (value: { scenes: (typeof work)[] }) => void;
    mocks.list.mockReturnValue(new Promise((resolve) => (resolveScenes = resolve)));
    mount();

    expect(screen.getAllByText("正在读取已保存的配置…")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: /读取配置中/ }).every((button) => button.hasAttribute("disabled")),
    ).toBe(true);
    expect(screen.queryByText("选择要切换的配置；未选择的项目保持原样。")).not.toBeInTheDocument();

    resolveScenes({ scenes: [work] });
    expect(await screen.findByText("选择要切换的配置；未选择的项目保持原样。")).toBeInTheDocument();
    expect(screen.getByText("待配置")).toBeInTheDocument();
  });
  it("does not present a failed scene read as an unconfigured mode", async () => {
    mocks.list.mockRejectedValue(new Error("配置读取异常"));
    mount();

    expect(await screen.findAllByText("配置状态未确认，请刷新工作台重试。")).toHaveLength(2);
    expect(screen.getAllByText("读取失败")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "暂不可用" }).every((button) => button.hasAttribute("disabled"))).toBe(
      true,
    );
    expect(screen.queryByText("选择要切换的配置；未选择的项目保持原样。")).not.toBeInTheDocument();
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("requires first confirmation and cancellation never applies the mode", async () => {
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "切换到工作模式" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("目标：公司配置")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("remembers the confirmed target and consumes only its preview token", async () => {
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "切换到工作模式" }));
    await userEvent.click(await screen.findByRole("button", { name: "确认切换" }));
    await waitFor(() => expect(mocks.apply).toHaveBeenCalledExactlyOnceWith("bound-mode", true));
    await waitFor(() => expect(notifications.success).toHaveBeenCalledExactlyOnceWith("工作模式 · 切换完成"));
    expect(screen.queryByText("工作模式 · 切换完成")).not.toBeInTheDocument();
  });
  it("keeps a warned switch in place instead of reporting a clean one", async () => {
    mocks.preview.mockResolvedValue({ name: "工作模式", token: "warned", one_click_ready: true, items: [] });
    mocks.apply.mockResolvedValue({
      success: true,
      warning: "网卡未切换，其余项目已生效",
      steps: [{ label: "网络", status: "skipped", message: "未获得管理员授权" }],
    });
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "切换到工作模式" }));
    expect(await screen.findByText("工作模式 · 切换完成，有告警")).toBeInTheDocument();
    expect(screen.getByText("网卡未切换，其余项目已生效")).toBeInTheDocument();
    expect(notifications.success).not.toHaveBeenCalled();
  });
  it("directly applies unchanged approved targets after fresh preflight", async () => {
    mocks.preview.mockResolvedValue({ name: "工作模式", token: "fresh-approved", one_click_ready: true, items: [] });
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "切换到工作模式" }));
    await waitFor(() => expect(mocks.apply).toHaveBeenCalledExactlyOnceWith("fresh-approved", false));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith(work);
  });
  it("configures all four categories without changing the machine", async () => {
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "配置居家模式" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(await within(dialog).findByRole("combobox", { name: "环境 · SDK" }));
    await userEvent.click(screen.getByRole("option", { name: "公司配置" }));
    await userEvent.click(within(dialog).getByRole("tab", { name: /镜像源/ }));
    await userEvent.click(within(dialog).getByRole("combobox", { name: "npm" }));
    await userEvent.click(screen.getByRole("option", { name: "npmmirror" }));
    await userEvent.click(within(dialog).getByRole("tab", { name: /代理/ }));
    await userEvent.click(within(dialog).getByRole("combobox", { name: "手动代理" }));
    await userEvent.click(screen.getByRole("option", { name: "关闭" }));
    await userEvent.click(within(dialog).getByRole("tab", { name: /IP.*DNS/ }));
    await userEvent.click(within(dialog).getByRole("combobox", { name: "网卡配置" }));
    await userEvent.click(screen.getByRole("option", { name: "自动获取" }));
    await userEvent.click(within(dialog).getByRole("combobox", { name: "目标网卡" }));
    await userEvent.click(screen.getByRole("option", { name: "Ethernet" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "保存模式配置" }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "workbench-home",
          name: "居家模式",
          environment: [{ manager: "sdk", profile_id: "office" }],
          mirrors: [{ source: "npm", scope: "file", value: "https://registry.npmmirror.com/" }],
          proxy: expect.objectContaining({ enabled: false }),
          network: { profile_id: "dhcp", interface: "Ethernet" },
        }),
      ),
    );
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("keeps the editor open while a mode save is pending", async () => {
    let finish!: () => void;
    mocks.save.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "配置居家模式" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(await within(dialog).findByRole("button", { name: "保存模式配置" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(within(dialog).getByRole("button", { name: "关闭" })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it.each([
    ["编辑工作模式", "配置工作模式"],
    ["配置居家模式", "配置居家模式"],
  ])("keeps %s open after outside clicks and preserves the draft", async (trigger, title) => {
    mount();
    await userEvent.click(await screen.findByRole("button", { name: trigger }));
    const dialog = await screen.findByRole("dialog", { name: title });
    await userEvent.click(await within(dialog).findByRole("combobox", { name: "环境 · SDK" }));
    await userEvent.click(screen.getByRole("option", { name: "公司配置" }));
    fireEvent.pointerDown(document.body, { pointerType: "mouse", button: 0 });
    fireEvent.pointerUp(document.body, { pointerType: "mouse", button: 0 });
    fireEvent.click(document.body, { button: 0 });
    expect(screen.getByRole("dialog", { name: title })).toBe(dialog);
    expect(within(dialog).getByRole("combobox", { name: "环境 · SDK" })).toHaveTextContent("公司配置");
    await userEvent.click(within(dialog).getByRole("tab", { name: /代理/ }));
    await userEvent.click(within(dialog).getByRole("combobox", { name: "手动代理" }));
    await userEvent.click(screen.getByRole("option", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: title })).toBe(dialog);
    await userEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    const discard = await screen.findByRole("alertdialog");
    // 确认弹窗打开时宿主 dialog 可能被标记为 inert/aria-hidden，先从 DOM 断言它没有被销毁，
    // 关闭确认弹窗后再按可访问角色断言仍是同一个 dialog。
    expect(dialog.isConnected).toBe(true);
    await userEvent.click(within(discard).getByRole("button", { name: "继续编辑" }));
    expect(await screen.findByRole("dialog", { name: title })).toBe(dialog);
    await userEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    const confirmDiscard = await screen.findByRole("alertdialog");
    await userEvent.click(within(confirmDiscard).getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("closes an unchanged mode editor without asking", async () => {
    mount();
    const dialog = await openModeEditor();
    await userEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("asks before discarding an edited draft on Escape and keeps the editor when cancelled", async () => {
    mount();
    const dialog = await openModeEditor();
    await userEvent.click(within(dialog).getByRole("combobox", { name: "环境 · SDK" }));
    await userEvent.click(screen.getByRole("option", { name: "公司配置" }));
    await userEvent.keyboard("{Escape}");
    const discard = await screen.findByRole("alertdialog");
    expect(within(discard).getByText("当前模式的改动尚未保存，关闭后会丢失。")).toBeInTheDocument();
    await userEvent.click(within(discard).getByRole("button", { name: "继续编辑" }));
    expect(screen.getByRole("dialog", { name: "配置居家模式" })).toBe(dialog);
    await userEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    const confirmDiscard = await screen.findByRole("alertdialog");
    await userEvent.click(within(confirmDiscard).getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("does not report partial failure as successful mode activation", async () => {
    mocks.preview.mockResolvedValue({ token: "fresh", one_click_ready: true, items: [] });
    mocks.apply.mockResolvedValue({
      success: false,
      steps: [
        { label: "网络", status: "failed", message: "网卡应用失败" },
        { label: "镜像源", status: "restore_failed", message: "后续修改，未覆盖" },
      ],
    });
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "切换到工作模式" }));
    expect(await screen.findByText("工作模式 · 未完整切换")).toBeInTheDocument();
    expect(screen.getByText("镜像源：后续修改，未覆盖")).toBeInTheDocument();
    expect(screen.queryByText("最近切换")).not.toBeInTheDocument();
  });
});
