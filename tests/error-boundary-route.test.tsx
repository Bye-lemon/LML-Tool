import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";

let throwing = false;

function Page() {
  if (throwing) throw new Error("页面渲染失败");
  return <p>恢复后的页面</p>;
}

beforeEach(() => {
  throwing = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ErrorBoundary 按路由恢复", () => {
  it("resetKey 变化后清除错误并渲染新路由", async () => {
    throwing = true;
    const { rerender } = render(
      <ErrorBoundary resetKey="/voice">
        <Page />
      </ErrorBoundary>,
    );
    expect(await screen.findByText("页面渲染出错")).toBeVisible();
    expect(screen.getByText("其它页面仍可使用；返回工作台或重新加载后可继续。")).toBeVisible();
    expect(screen.getByRole("button", { name: "重新加载" })).toBeVisible();

    throwing = false;
    rerender(
      <ErrorBoundary resetKey="/home">
        <Page />
      </ErrorBoundary>,
    );
    expect(await screen.findByText("恢复后的页面")).toBeVisible();
    expect(screen.queryByText("页面渲染出错")).not.toBeInTheDocument();
  });

  it("返回工作台会重置错误并交给外层导航", async () => {
    const goHome = vi.fn(() => {
      throwing = false;
    });
    throwing = true;
    render(
      <ErrorBoundary resetKey="/voice" onGoHome={goHome}>
        <Page />
      </ErrorBoundary>,
    );
    await screen.findByText("页面渲染出错");
    await userEvent.click(screen.getByRole("button", { name: "返回工作台" }));
    expect(goHome).toHaveBeenCalledOnce();
    expect(await screen.findByText("恢复后的页面")).toBeVisible();
  });
});
