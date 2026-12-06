import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EnvPage from "@/pages/EnvPage";

const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  showConfirm: vi.fn(),
  showAlert: vi.fn(),
  sessions: { list: vi.fn(), save: vi.fn(), preview: vi.fn(), start: vi.fn() },
  scenes: { list: vi.fn(), save: vi.fn(), remove: vi.fn(), preview: vi.fn(), apply: vi.fn() },
  loadEnvConfig: vi.fn(),
  loadProxyConfig: vi.fn(),
  loadNetworkConfig: vi.fn(),
  listNetworkInterfaces: vi.fn(),
  states: { data: [] as unknown[], isLoading: false, isFetching: false, error: null as Error | null },
  refetch: vi.fn(),
  emptyConfig: false,
  listeners: new Set<() => void>(),
}));
vi.mock("@/components/layout/ConfirmProvider", () => ({
  useModals: () => ({ showAlert: mocks.showAlert, showConfirm: mocks.showConfirm }),
}));
vi.mock("@/hooks/useMutations", () => ({ useApplyEnvProfileMutation: () => ({ mutateAsync: mocks.apply }) }));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("@/lib/project-sessions", async (original) => ({
  ...(await original<typeof import("@/lib/project-sessions")>()),
  listProjectSessions: mocks.sessions.list,
  saveProjectSession: mocks.sessions.save,
  previewProjectSession: mocks.sessions.preview,
  startProjectSession: mocks.sessions.start,
}));
vi.mock("@/lib/environment-scenes", async (original) => ({
  ...(await original<typeof import("@/lib/environment-scenes")>()),
  sceneApi: mocks.scenes,
}));
vi.mock("@/lib/tauri-commands", async (original) => ({
  ...(await original<typeof import("@/lib/tauri-commands")>()),
  loadEnvConfig: mocks.loadEnvConfig,
  loadProxyConfig: mocks.loadProxyConfig,
  loadNetworkConfig: mocks.loadNetworkConfig,
  listNetworkInterfaces: mocks.listNetworkInterfaces,
}));
vi.mock("@/hooks/useQueries", () => ({
  useEnvConfigQuery: () => ({
    data: {
      managers: (mocks.emptyConfig ? [] : ["one", "two"]).map((manager) => ({
        manager,
        label: manager,
        vars: ["API_HOST"],
        active: "a",
        profiles: [
          { profile_id: "a", name: "Profile A" },
          { profile_id: "b", name: "Profile B" },
        ],
      })),
    },
    isLoading: false,
    isFetching: false,
    refetch: mocks.refetch,
  }),
  useEnvStatesQuery: () => ({
    ...useSyncExternalStore(
      (listener) => {
        mocks.listeners.add(listener);
        return () => mocks.listeners.delete(listener);
      },
      () => mocks.states,
    ),
    refetch: mocks.refetch,
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.emptyConfig = false;
  mocks.states = { data: [], isLoading: false, isFetching: false, error: null };
  mocks.sessions.list.mockResolvedValue([]);
  mocks.showConfirm.mockResolvedValue(true);
  mocks.scenes.list.mockResolvedValue({ scenes: [] });
  mocks.loadEnvConfig.mockResolvedValue({ managers: [] });
  mocks.loadProxyConfig.mockResolvedValue({ server_profiles: [], bypass_profiles: [] });
  mocks.loadNetworkConfig.mockResolvedValue({ profiles: [] });
  mocks.listNetworkInterfaces.mockResolvedValue([]);
});
afterEach(cleanup);
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <EnvPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

it("keeps unknown, loading and failed state distinct from unset", () => {
  mocks.states.isLoading = true;
  mocks.states.isFetching = true;
  const { rerender } = renderPage();
  expect(screen.queryByText("未设置")).not.toBeInTheDocument();
  expect(screen.getAllByLabelText("加载环境状态")).toHaveLength(2);
  expect(screen.getByRole("button", { name: /刷新/ })).toBeDisabled();
  mocks.states = { data: [], isLoading: false, isFetching: false, error: new Error("read failed") };
  act(() => mocks.listeners.forEach((listener) => listener()));
  rerender(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <EnvPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(screen.getByText("读取环境状态失败")).toBeInTheDocument();
  expect(screen.queryByText("未设置")).not.toBeInTheDocument();
});

it("marks actual matching profile instead of the last applied profile", () => {
  mocks.states.data = [
    { manager: "one", active_profile_id: "a", matched_profile_id: "b", env_vars: [], effective_source: "env" },
  ];
  renderPage();
  const section = screen.getByRole("heading", { name: "one" }).closest("[aria-labelledby]") as HTMLElement;
  expect(
    within(within(section).getByRole("button", { name: /Profile A/ })).queryByText("当前"),
  ).not.toBeInTheDocument();
  expect(within(within(section).getByRole("button", { name: /Profile B/ })).getByText("当前")).toBeInTheDocument();
});

it("locks all profiles of the busy manager and preserves other pending managers", async () => {
  const finishes: Array<() => void> = [];
  mocks.apply.mockImplementation(() => new Promise<string>((resolve) => finishes.push(() => resolve("done"))));
  renderPage();
  const first = screen.getAllByRole("button", { name: /Profile A/ });
  const second = screen.getAllByRole("button", { name: /Profile B/ });
  await userEvent.click(first[0]);
  expect(screen.getByRole("status", { name: "Profile 应用状态 one" })).toHaveTextContent(
    "正在为 one 应用 Profile：Profile A",
  );
  expect(first[0]).toBeDisabled();
  expect(second[0]).toBeDisabled();
  expect(first[1]).toBeEnabled();
  await userEvent.click(second[0]);
  expect(mocks.apply).toHaveBeenCalledTimes(1);
  await userEvent.click(first[1]);
  expect(screen.getByRole("status", { name: "Profile 应用状态 two" })).toHaveTextContent(
    "正在为 two 应用 Profile：Profile A",
  );
  await act(async () => finishes[0]());
  expect(first[0]).toBeEnabled();
  expect(first[1]).toBeDisabled();
  await act(async () => finishes[1]());
  expect(first[1]).toBeEnabled();
});

it("announces environment refresh without making every manager card a live region", () => {
  const { container } = renderPage();
  expect(container.querySelector(".relative.space-y-4")).not.toHaveAttribute("aria-live");

  mocks.states = { ...mocks.states, isFetching: true };
  act(() => mocks.listeners.forEach((listener) => listener()));

  expect(screen.getByRole("status", { name: "环境状态刷新" })).toHaveTextContent("正在刷新环境状态");
});

it("explains persisted versus inherited process values without applying a profile", () => {
  mocks.states.data = [
    {
      manager: "one",
      effective_source: "env",
      active_profile_id: "a",
      matched_profile_id: "a",
      env_vars: [
        {
          name: "API_HOST",
          value: "https://new.invalid",
          persisted: true,
          persisted_value: "https://new.invalid",
          process_value: "https://old.invalid",
          source: "user",
          process_differs: true,
        },
      ],
    },
  ];
  renderPage();
  expect(screen.getByText("用户持久配置")).toBeInTheDocument();
  expect(screen.getByText(/应用进程值：https:\/\/old.invalid/)).toBeInTheDocument();
  expect(screen.getByText(/已打开的终端和其他应用需重新启动/)).toBeInTheDocument();
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("labels process-only environment values separately from user persistence", () => {
  mocks.states.data = [
    {
      manager: "one",
      effective_source: "env",
      active_profile_id: "",
      env_vars: [
        {
          name: "API_HOST",
          value: "https://inherited.invalid",
          persisted: false,
          process_value: "https://inherited.invalid",
          source: "process",
          process_differs: false,
        },
      ],
    },
  ];
  renderPage();
  expect(screen.getByText("应用进程继承")).toBeInTheDocument();
  expect(screen.queryByText("用户持久配置")).not.toBeInTheDocument();
});

it("does not present cached values or matching profiles as current when state refresh fails", () => {
  mocks.states.data = [
    {
      manager: "one",
      effective_source: "env",
      active_profile_id: "a",
      matched_profile_id: "a",
      env_vars: [{ name: "API_HOST", value: "https://stale.invalid", persisted: true, source: "user" }],
    },
  ];
  mocks.states.error = new Error("mock status denied");
  renderPage();
  expect(screen.getByText("读取环境状态失败")).toBeInTheDocument();
  expect(screen.queryByText("https://stale.invalid")).not.toBeInTheDocument();
  expect(screen.queryByText("当前")).not.toBeInTheDocument();
  expect(screen.getAllByText("状态未知")).toHaveLength(2);
});

it("links an empty environment configuration to environment project settings", () => {
  mocks.emptyConfig = true;
  renderPage();
  expect(screen.getByRole("link", { name: "配置环境变量项目" })).toHaveAttribute("href", "/env/projects");
  expect(mocks.apply).not.toHaveBeenCalled();
});

const sessionOne = {
  id: "session-one",
  name: "会话一",
  directory: "C:\\one",
  program: "C:\\one\\app.exe",
  args: [],
  variables: {},
  showConsole: true,
};
const sessionTwo = {
  ...sessionOne,
  id: "session-two",
  name: "会话二",
  directory: "C:\\two",
  program: "C:\\two\\app.exe",
};
const sceneOne = { id: "scene-one", name: "场景一", environment: [], proxy: null, network: null };
const sceneTwo = { ...sceneOne, id: "scene-two", name: "场景二" };

async function openSessionTab() {
  await userEvent.click(screen.getByRole("tab", { name: "项目会话" }));
  await waitFor(() => expect(screen.getByLabelText("会话名称")).toBeEnabled());
}
async function openScenesTab() {
  await userEvent.click(screen.getByRole("tab", { name: "环境场景" }));
  await waitFor(() => expect(screen.getByLabelText("场景名称")).toBeEnabled());
}

it("keeps the project session draft after switching tabs and back", async () => {
  mocks.sessions.list.mockResolvedValue([sessionOne]);
  renderPage();
  await openSessionTab();
  await screen.findByRole("button", { name: "会话一" });
  await userEvent.type(screen.getByLabelText("会话名称"), "草稿会话");
  await userEvent.click(screen.getByRole("tab", { name: "用户环境变量" }));
  expect(screen.getByLabelText("会话名称")).not.toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "项目会话" }));
  expect(screen.getByLabelText("会话名称")).toHaveValue("草稿会话");
});

it("keeps the environment scene draft after switching tabs and back", async () => {
  mocks.scenes.list.mockResolvedValue({ scenes: [sceneOne] });
  renderPage();
  await openScenesTab();
  await screen.findByRole("button", { name: "场景一" });
  await userEvent.type(screen.getByLabelText("场景名称"), "草稿场景");
  await userEvent.click(screen.getByRole("tab", { name: "用户环境变量" }));
  expect(screen.getByLabelText("场景名称")).not.toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "环境场景" }));
  expect(screen.getByLabelText("场景名称")).toHaveValue("草稿场景");
});

it("confirms before replacing an edited session with another saved one", async () => {
  mocks.sessions.list.mockResolvedValue([sessionOne, sessionTwo]);
  renderPage();
  await openSessionTab();
  await userEvent.click(await screen.findByRole("button", { name: "会话一" }));
  const name = screen.getByLabelText("会话名称");
  expect(name).toHaveValue("会话一");
  await userEvent.type(name, "-草稿");
  mocks.showConfirm.mockResolvedValue(false);
  await userEvent.click(screen.getByRole("button", { name: "会话二" }));
  await waitFor(() =>
    expect(mocks.showConfirm).toHaveBeenCalledWith(
      "切换项目会话",
      expect.stringContaining("当前编辑尚未保存"),
      expect.objectContaining({ confirmText: "放弃修改并切换" }),
    ),
  );
  expect(name).toHaveValue("会话一-草稿");
  mocks.showConfirm.mockResolvedValue(true);
  await userEvent.click(screen.getByRole("button", { name: "会话二" }));
  await waitFor(() => expect(name).toHaveValue("会话二"));
});

it("confirms before replacing an edited scene with another saved one", async () => {
  mocks.scenes.list.mockResolvedValue({ scenes: [sceneOne, sceneTwo] });
  renderPage();
  await openScenesTab();
  await userEvent.type(screen.getByLabelText("场景名称"), "草稿场景");
  mocks.showConfirm.mockResolvedValue(false);
  await userEvent.click(screen.getByRole("button", { name: "场景二" }));
  await waitFor(() =>
    expect(mocks.showConfirm).toHaveBeenCalledWith(
      "切换环境场景",
      expect.stringContaining("当前编辑尚未保存"),
      expect.objectContaining({ confirmText: "放弃修改并切换" }),
    ),
  );
  expect(screen.getByLabelText("场景名称")).toHaveValue("草稿场景");
  mocks.showConfirm.mockResolvedValue(true);
  await userEvent.click(screen.getByRole("button", { name: "场景二" }));
  await waitFor(() => expect(screen.getByLabelText("场景名称")).toHaveValue("场景二"));
});
