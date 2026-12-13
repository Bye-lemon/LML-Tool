import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { STATE_COPY } from "@/lib/state-copy";
import NetworkPage from "@/pages/net/NetworkPage";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  apply: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  query: vi.fn(),
  listeners: new Set<() => void>(),
}));
vi.mock("@/lib/tauri-commands", () => ({ previewNetworkProfile: mocks.preview }));
vi.mock("@/lib/feedback", () => ({
  notifyOperationError: mocks.error,
  notifyOperationSuccess: mocks.success,
  queryErrorDescription: (error: unknown) => String(error),
}));
vi.mock("@/hooks/useMutations", () => ({ useApplyNetworkProfileMutation: () => ({ mutateAsync: mocks.apply }) }));
vi.mock("@/hooks/useQueries", () => ({
  useNetworkBundleQuery: () =>
    useSyncExternalStore(
      (listener) => {
        mocks.listeners.add(listener);
        return () => mocks.listeners.delete(listener);
      },
      () => mocks.query(),
    ),
}));

const target = {
  profile_id: "mock-profile",
  name: "Mock profile",
  mode: "dhcp",
  ip: "",
  mask: "",
  gateway: "",
  dns_display: "自动",
};
const current = {
  mode: "static",
  ip: "192.0.2.8",
  mask: "255.255.255.0",
  gateway: "192.0.2.1",
  dns_display: "192.0.2.53",
};
beforeAll(() => {
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
  HTMLElement.prototype.scrollIntoView = () => {};
});
beforeEach(() => {
  vi.resetAllMocks();
  mocks.query.mockReturnValue({
    data: { network: { profiles: [target] }, interfaces: ["Mock Ethernet"], elevated: false },
    isLoading: false,
  });
  mocks.preview.mockResolvedValue({ current, target, snapshot_token: "mock-snapshot" });
});
afterEach(cleanup);

function renderPage(route = "/net/interface") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <NetworkPage />
    </MemoryRouter>,
  );
}

async function openPreview() {
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(screen.getByRole("option", { name: "Mock Ethernet" }));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  await screen.findByRole("alertdialog");
}

it("marks the command palette profile without automatically previewing or applying", () => {
  renderPage("/net/interface?profile=mock-profile");
  expect(screen.getByText("待预览")).toBeInTheDocument();
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("requires an interface and never requests a mutation without a preview", async () => {
  renderPage();
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.error).toHaveBeenCalledWith("请选择网卡", expect.any(String));
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("shows the actual previous settings and cancellation never mutates", async () => {
  renderPage();
  await openPreview();
  expect(screen.getByText(/192\.0\.2\.8/)).toBeInTheDocument();
  expect(screen.getByText(/恢复失败时将显示手动恢复信息/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(mocks.apply).not.toHaveBeenCalled();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("does not mutate or open a confirmation when snapshot capture fails", async () => {
  mocks.preview.mockRejectedValue(new Error("快照读取失败"));
  renderPage();
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(screen.getByRole("option", { name: "Mock Ethernet" }));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("快照读取失败");
  expect(mocks.apply).not.toHaveBeenCalled();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it.each([
  "未修改网络：网卡或 profile 已变化，请重新预览并确认。",
  "DNS 设置失败；恢复未完整完成，网络可能已部分修改。手动恢复 IP=192.0.2.8",
])("keeps mocked application failure visible: %s", async (failure) => {
  mocks.apply.mockRejectedValue(new Error(failure));
  renderPage();
  await openPreview();
  await userEvent.click(screen.getByRole("button", { name: "确认应用" }));
  await waitFor(() =>
    expect(mocks.apply).toHaveBeenCalledWith({
      profileId: "mock-profile",
      interfaceOverride: "Mock Ethernet",
      expectedPreview: "mock-snapshot",
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(failure);
  expect(mocks.success).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "应用" })).toBeEnabled();
});

it("shows selected interface details, then clears stale actual values after refresh failure", async () => {
  const data = {
    network: { profiles: [target] },
    interfaces: ["Mock Ethernet"],
    elevated: false,
    details: [
      { name: "Mock Ethernet", status: "Up", description: "Mock NIC", ipv4: ["192.0.2.44/24"], dns: ["192.0.2.53"] },
    ],
    detailsError: null,
  };
  mocks.query.mockReturnValue({ data, isLoading: false, refetch: vi.fn() });
  const view = renderPage();
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(screen.getByRole("option", { name: "Mock Ethernet" }));
  expect(screen.getByText("192.0.2.44/24")).toBeInTheDocument();
  mocks.query.mockReturnValue({ data, isLoading: false, error: new Error("mock refresh denied"), refetch: vi.fn() });
  act(() => mocks.listeners.forEach((listener) => listener()));
  view.rerender(
    <MemoryRouter>
      <NetworkPage />
    </MemoryRouter>,
  );
  expect(screen.queryByText("192.0.2.44/24")).not.toBeInTheDocument();
  expect(screen.getByText("当前网卡详情未知，请刷新状态。")).toBeInTheDocument();
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("distinguishes unavailable NIC details from unassigned addresses", async () => {
  mocks.query.mockReturnValue({
    data: {
      network: { profiles: [target] },
      interfaces: ["Mock Ethernet"],
      elevated: false,
      details: [],
      detailsError: "mock details denied",
    },
    isLoading: false,
    refetch: vi.fn(),
  });
  renderPage();
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(screen.getByRole("option", { name: "Mock Ethernet" }));
  expect(screen.getByRole("alert")).toHaveTextContent("mock details denied");
  expect(screen.getByText("当前网卡详情未知，请刷新状态。")).toBeInTheDocument();
  expect(screen.queryByText("未分配")).not.toBeInTheDocument();
});

it("links an empty network configuration to its specific settings page", () => {
  mocks.query.mockReturnValue({
    data: { network: { profiles: [] }, interfaces: [], elevated: false, details: [] },
    isLoading: false,
    refetch: vi.fn(),
  });
  renderPage();
  expect(screen.getByRole("link", { name: STATE_COPY.unconfigured.action })).toHaveAttribute(
    "href",
    "/net/interface/manage",
  );
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.apply).not.toHaveBeenCalled();
});
