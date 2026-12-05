import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EnvPage from "@/pages/EnvPage";

const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  states: { data: [] as unknown[], isLoading: false, isFetching: false, error: null as Error | null },
  refetch: vi.fn(),
  emptyConfig: false,
  listeners: new Set<() => void>(),
}));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showAlert: vi.fn() }) }));
vi.mock("@/hooks/useMutations", () => ({ useApplyEnvProfileMutation: () => ({ mutateAsync: mocks.apply }) }));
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
});
afterEach(cleanup);
const renderPage = () =>
  render(
    <MemoryRouter>
      <EnvPage />
    </MemoryRouter>,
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
    <MemoryRouter>
      <EnvPage />
    </MemoryRouter>,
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
