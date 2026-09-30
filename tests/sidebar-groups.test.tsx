import { cleanup, render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

afterEach(cleanup);

it("keeps collapsed group links keyboard reachable in the bounded flyout", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <TooltipProvider>
            <AppSidebar
              expanded={false}
              enabledToolIds={new Set(["file-base64", "code-stats"])}
              settingsActive={false}
              pageAgentActive={false}
              onToggleExpand={() => {}}
              onTogglePageAgent={() => {}}
            />
          </TooltipProvider>
        ),
      },
    ],
    { initialEntries: ["/file-base64"] },
  );
  render(<RouterProvider router={router} />);
  const trigger = screen.getByRole("button", { name: "工具" });
  await user.click(trigger);
  expect(screen.getByRole("dialog")).toHaveClass(
    "max-h-[var(--radix-popover-content-available-height)]",
    "overflow-y-auto",
  );
  await user.tab();
  expect(screen.getByRole("link", { name: "Base64 编解码" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("link", { name: "代码量统计" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it("lets the current group collapse and expands it on navigation to another child", async () => {
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <TooltipProvider>
            <AppSidebar
              expanded
              enabledToolIds={new Set(["file-base64", "code-stats"])}
              settingsActive={false}
              pageAgentActive={false}
              onToggleExpand={() => {}}
              onTogglePageAgent={() => {}}
            />
          </TooltipProvider>
        ),
      },
    ],
    { initialEntries: ["/file-base64"] },
  );
  render(<RouterProvider router={router} />);
  const group = screen.getByRole("button", { name: "工具" });
  expect(group).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(group);
  expect(group).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("link", { name: "Base64 编解码" })).not.toBeInTheDocument();
  await act(() => router.navigate("/code-stats"));
  await waitFor(() => expect(group).toHaveAttribute("aria-expanded", "true"));
  expect(screen.getByRole("link", { name: "代码量统计" })).toHaveAttribute("aria-current", "page");
});
