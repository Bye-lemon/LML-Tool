import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import PortForwardPage from "@/pages/PortForwardPage";
import type { PortForwardTunnel } from "@/types/port-forward";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  remove: vi.fn(),
  keep: vi.fn(),
  confirm: vi.fn(),
  ssh: vi.fn(),
}));

vi.mock("@/hooks/usePortForwardQueries", () => ({
  usePortForwardsQuery: () => mocks.list(),
  useSavePortForward: () => ({ mutateAsync: mocks.save, isPending: false }),
  useTunnelCommand: (action: "start" | "stop" | "delete") => ({
    mutateAsync: action === "start" ? mocks.start : action === "stop" ? mocks.stop : mocks.remove,
    isPending: false,
  }),
  useKeepPortForward: () => ({ mutateAsync: mocks.keep, isPending: false }),
}));

vi.mock("@/hooks/useSshConfigQueries", () => ({
  useSshConfigQuery: () => mocks.ssh(),
}));

vi.mock("@/components/layout/ConfirmProvider", () => ({
  useModals: () => ({ showConfirm: mocks.confirm }),
}));

vi.mock("@/lib/feedback", () => ({
  copyTextToClipboard: vi.fn(async () => true),
  formatError: (error: unknown) => String(error),
  notifyOperationError: vi.fn(),
  notifyOperationSuccess: vi.fn(),
}));

function tunnel(overrides: Partial<PortForwardTunnel>): PortForwardTunnel {
  return {
    id: "a",
    name: "Jupyter Lab",
    direction: "L",
    hostAlias: "gpu-box",
    listenAddress: "127.0.0.1",
    listenPort: 8888,
    targetHost: "localhost",
    targetPort: 8888,
    ephemeral: false,
    autoReconnect: true,
    autoStart: true,
    status: "running",
    message: null,
    pid: 4242,
    startedAt: Date.now() - 5 * 60000,
    command: "ssh -N -L 127.0.0.1:8888:localhost:8888 gpu-box",
    log: [{ at: Date.now(), kind: "ok", text: "隧道已建立，监听已就绪" }],
    ...overrides,
  };
}

const tunnels: PortForwardTunnel[] = [
  tunnel({}),
  tunnel({
    id: "b",
    name: "预览站点",
    direction: "R",
    hostAlias: "prod-web",
    listenAddress: "0.0.0.0",
    listenPort: 9000,
    targetHost: "localhost",
    targetPort: 5173,
    status: "stopped",
    startedAt: null,
    pid: null,
    autoStart: false,
    command: "ssh -N -R 0.0.0.0:9000:localhost:5173 prod-web",
    log: [],
  }),
  tunnel({ id: "c", name: "临时 · 文档站", ephemeral: true, listenPort: 8000, autoStart: false }),
];

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <PortForwardPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("PortForwardPage", () => {
  beforeEach(() => {
    mocks.list.mockReturnValue({ data: tunnels, isLoading: false, isError: false, error: null });
    mocks.ssh.mockReturnValue({ data: { content: "Host gpu-box\n  HostName 10.0.0.1\n" } });
    mocks.confirm.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows the saved tunnels grouped by direction", async () => {
    renderPage();
    const list = screen.getByRole("list", { name: "隧道列表" });
    expect(within(list).getByText("Jupyter Lab")).toBeTruthy();
    expect(within(list).queryByText("预览站点")).toBeNull();
    expect(screen.getByRole("tab", { name: /本地转发/ })).toBeTruthy();
  });

  it("switches to reverse tunnels and shows the -R command", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab", { name: /远程转发/ }));
    expect(screen.getAllByText("预览站点").length).toBeGreaterThan(0);
    expect(screen.getByText(/ssh -N -R 0\.0\.0\.0:9000/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "-R 远程转发" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens a draft when creating a tunnel", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "新建隧道" }));
    expect(screen.getByText("草稿")).toBeTruthy();
    expect(screen.getByRole("button", { name: "保存" })).not.toHaveProperty("disabled", true);
  });

  it("shows the temporary tab with its banner", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab", { name: /临时隧道/ }));
    expect(screen.getByText(/临时隧道不写入配置/)).toBeTruthy();
    expect(screen.getAllByText("临时").length).toBeGreaterThan(0);
  });
});
