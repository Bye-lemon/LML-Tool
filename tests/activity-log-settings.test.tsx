import { cleanup, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ActivityLogSettings from "@/pages/settings/ActivityLogSettings";

const mock = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("@/hooks/useSystemQueries", () => ({ useOperationLogsQuery: mock.query }));

beforeEach(() => {
  vi.clearAllMocks();
  mock.query.mockReturnValue({
    data: [
      { ts: 1_700_000_000, kind: "apply_proxy", status: "ok", summary: "切换系统代理", data: {} },
      { ts: 1_700_000_060, kind: "apply_network_profile", status: "error", summary: "网络 profile 失败", data: {} },
      { ts: 1_700_000_120, kind: "legacy_operation", status: "cancelled", summary: "旧版本操作", data: {} },
    ],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    isFetching: false,
  });
});

afterEach(cleanup);

it("localizes operation status codes and exposes machine-readable timestamps", () => {
  const { container } = render(
    <TooltipProvider>
      <ActivityLogSettings />
    </TooltipProvider>,
  );

  expect(screen.getByText("成功")).toBeInTheDocument();
  expect(screen.getByText("失败")).toBeInTheDocument();
  expect(screen.getByText("状态未知")).toBeInTheDocument();
  expect(screen.queryByText("ok")).not.toBeInTheDocument();
  expect(screen.queryByText("error")).not.toBeInTheDocument();
  expect(screen.queryByText("cancelled")).not.toBeInTheDocument();
  expect(container.querySelector("time")).toHaveAttribute("datetime", "2023-11-14T22:13:20.000Z");
});
