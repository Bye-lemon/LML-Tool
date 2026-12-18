import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import NavPage from "@/pages/NavPage";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  loadLocal: vi.fn(),
  loadMirror: vi.fn(),
  settings: vi.fn(),
  sync: vi.fn(),
  open: vi.fn(),
  notify: vi.fn(),
  refresh: vi.fn(),
  hydrate: vi.fn(),
  listen: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@/lib/tauri-commands", () => ({
  loadNavConfig: mocks.loadLocal,
  loadWebstackMirrorCache: mocks.loadMirror,
  getGeneralSettings: mocks.settings,
  syncWebstackMirror: mocks.sync,
  openUrl: mocks.open,
}));
// No app timers, logo downloads, browser opening or native bridge are allowed in these tests.
vi.mock("@/app/webstack", () => ({
  setRefreshWebstackMirrorView: mocks.refresh,
  scheduleMirrorLogoHydration: mocks.hydrate,
}));
vi.mock("@/lib/feedback", async (original) => ({
  ...(await original<typeof import("@/lib/feedback")>()),
  notifyOperationError: mocks.notify,
}));
const local = [{ name: "Mock bookmarks", links: [{ label: "Mock local link", url: "https://local.invalid/" }] }];
const cached = {
  source_url: "https://source.invalid/",
  fetched_at_ms: 0,
  sections: [{ heading: "Mock cache", items: [{ title: "Cached link", url: "https://cached.invalid/" }] }],
};
const clients: QueryClient[] = [];
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
beforeEach(() => {
  vi.clearAllMocks();
  mocks.listen.mockResolvedValue(mocks.stop);
  mocks.loadLocal.mockResolvedValue(local);
  mocks.loadMirror.mockResolvedValue(cached);
  mocks.settings.mockResolvedValue({ webstack_sync_interval_minutes: 0 });
  mocks.sync.mockResolvedValue(cached);
  mocks.open.mockResolvedValue(undefined);
  vi.spyOn(window, "setInterval").mockReturnValue(1 as unknown as ReturnType<typeof window.setInterval>);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/nav"]}>
          <NavPage />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}
async function online() {
  await userEvent.click(await screen.findByRole("tab", { name: "在线镜像" }));
}

it("shows local load errors and recovers through retry without opening a browser", async () => {
  mocks.loadLocal.mockRejectedValueOnce(new Error("local config denied"));
  mount();
  expect(await screen.findByText("加载本地导航失败")).toBeInTheDocument();
  expect(screen.getByText("local config denied")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("button", { name: "Mock local link" })).toBeInTheDocument();
  expect(mocks.loadLocal).toHaveBeenCalledTimes(2);
  expect(mocks.loadMirror).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
});

it("shows mirror cache read errors and supports retry", async () => {
  mocks.loadMirror.mockRejectedValueOnce(new Error("mirror cache corrupt"));
  mount();
  await online();
  expect(await screen.findByText("加载镜像失败")).toBeInTheDocument();
  expect(screen.getByText("mirror cache corrupt")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("button", { name: "Cached link" })).toBeInTheDocument();
  expect(mocks.loadMirror).toHaveBeenCalledTimes(2);
});

it("leaves automatic synchronization to the native scheduler", async () => {
  mocks.settings.mockResolvedValue({ webstack_sync_interval_minutes: 1 });
  mount();
  await online();
  expect(await screen.findByRole("button", { name: "Cached link" })).toBeInTheDocument();
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(mocks.listen).toHaveBeenCalledWith("webstack-mirror-updated", expect.any(Function));
});

it("refreshes the mirror after a native update and detaches on leaving the page", async () => {
  const view = mount();
  await online();
  await waitFor(() => expect(mocks.listen).toHaveBeenCalled());
  const prior = mocks.loadMirror.mock.calls.length;
  await act(async () => mocks.listen.mock.calls[0][1]());
  await waitFor(() => expect(mocks.loadMirror.mock.calls.length).toBeGreaterThan(prior));
  view.unmount();
  expect(mocks.stop).toHaveBeenCalledOnce();
});

it("keeps cached links usable alongside a persisted sync failure", async () => {
  mocks.loadMirror.mockResolvedValue({ ...cached, last_sync_error: "previous sync failed" });
  mount();
  await online();
  expect(await screen.findByText("previous sync failed")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Cached link" }));
  expect(mocks.open).toHaveBeenCalledWith("https://cached.invalid/");
});

it("reports native browser open failure without removing the link", async () => {
  const error = new Error("mock browser unavailable");
  mocks.open.mockRejectedValue(error);
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "Mock local link" }));
  await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith("无法打开链接", error));
  expect(screen.getByRole("button", { name: "Mock local link" })).toBeInTheDocument();
});

it("registered mirror refresh actually refetches and is removed on unmount", async () => {
  const view = mount();
  await online();
  await screen.findByRole("button", { name: "Cached link" });
  const callback = [...mocks.refresh.mock.calls]
    .reverse()
    .find(([value]) => typeof value === "function")?.[0] as () => void;
  expect(callback).toBeTypeOf("function");
  await act(async () => callback());
  await waitFor(() => expect(mocks.loadMirror).toHaveBeenCalledTimes(2));
  view.unmount();
  expect(mocks.refresh).toHaveBeenLastCalledWith(null);
});

it("manually syncs, retries failure and keeps cached links available", async () => {
  mocks.sync.mockRejectedValueOnce(new Error("manual mock offline")).mockResolvedValueOnce(cached);
  mount();
  await online();
  await screen.findByRole("button", { name: "Cached link" });
  await userEvent.click(screen.getByRole("button", { name: "立即同步" }));
  expect(await screen.findByText(/manual mock offline/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cached link" })).toBeInTheDocument();
  mocks.loadMirror.mockResolvedValue({ ...cached, fetched_at_ms: Date.now() });
  await userEvent.click(screen.getByRole("button", { name: "重试同步" }));
  await waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(/manual mock offline/)).not.toBeInTheDocument());
  expect(mocks.loadMirror).toHaveBeenCalledTimes(2);
});

it("prevents timer and repeated clicks from duplicating an in-flight manual sync", async () => {
  mocks.settings.mockResolvedValue({ webstack_sync_interval_minutes: 1 });
  mocks.loadMirror.mockResolvedValue({ ...cached, fetched_at_ms: Date.now() });
  let finish!: (value: unknown) => void;
  mocks.sync.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  mount();
  await online();
  await screen.findByRole("button", { name: "Cached link" });
  const intervalCallback = vi.mocked(window.setInterval).mock.calls[0][0] as () => void;
  await userEvent.click(screen.getByRole("button", { name: "立即同步" }));
  await waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("button", { name: "同步中…" })).toBeDisabled();
  act(() => {
    intervalCallback();
    intervalCallback();
  });
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  await act(async () => finish(cached));
  await waitFor(() => expect(screen.getByRole("button", { name: "立即同步" })).toBeEnabled());
});

it("uses the mirror TOC to render and scroll to an offscreen virtual section", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-index") ? 280 : 400;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-index") ? 280 : 400;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(30000);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    height: 280,
    width: 600,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 600,
    bottom: 280,
    toJSON: () => ({}),
  });
  const scrollTo = vi.fn(function (this: HTMLElement, options: ScrollToOptions) {
    this.scrollTop = options.top ?? 0;
    queueMicrotask(() => this.dispatchEvent(new Event("scroll")));
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: scrollTo });
  mocks.loadMirror.mockResolvedValue({
    ...cached,
    sections: Array.from({ length: 100 }, (_, i) => ({
      heading: `Section ${i}`,
      subheading: `Detail ${i}`,
      items: [{ title: `Link ${i}`, url: `https://mock.invalid/${i}` }],
    })),
  });
  mount();
  await online();
  await screen.findByRole("button", { name: "Link 0" });
  expect(screen.queryByRole("button", { name: "Link 90" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Section 90" })).toHaveClass("min-h-8");
  const detail = screen.getByRole("button", { name: "Detail 90" });
  expect(detail).toHaveClass("min-h-8");
  await userEvent.click(detail);
  expect(await screen.findByRole("button", { name: "Link 90" })).toBeInTheDocument();
  expect(scrollTo).toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
});
