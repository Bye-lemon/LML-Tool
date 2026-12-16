import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import EnvPage from "@/pages/EnvPage";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { UnsavedChangesProvider } from "@/components/settings/UnsavedChangesProvider";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";

vi.mock("@/pages/ToolConfigPage", () => ({
  ToolConfigContent: function Config({ featureId }: { featureId: string }) {
    const [text, setText] = useState("");
    useUnsavedChanges(text !== "");
    return <input aria-label={featureId} value={text} onChange={(event) => setText(event.target.value)} />;
  },
}));
afterEach(cleanup);

it("opens configuration in the existing tab row and guards tab changes and browser history", async () => {
  const router = createMemoryRouter(
    [
      {
        element: (
          <ConfirmProvider>
            <UnsavedChangesProvider>
              <Outlet />
            </UnsavedChangesProvider>
          </ConfirmProvider>
        ),
        children: [
          {
            path: "/env",
            element: <EnvPage />,
            children: [
              { path: "projects", element: null },
              { path: "profiles", element: null },
            ],
          },
        ],
      },
    ],
    { initialEntries: ["/env/projects"] },
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(screen.getAllByRole("tablist")).toHaveLength(1);
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "用户环境变量",
    "项目管理",
    "Profile 管理",
  ]);
  expect(await screen.findByRole("tab", { name: "项目管理" })).toHaveAttribute("data-state", "active");
  fireEvent.change(screen.getByLabelText("env-projects"), { target: { value: "draft" } });
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("tab", { name: "Profile 管理" }), { key: "Enter" });
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
  });
  expect(screen.getByLabelText("env-projects")).toHaveValue("draft");
  expect(await screen.findByRole("tab", { name: "项目管理" })).toHaveAttribute("data-state", "active");
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("tab", { name: "Profile 管理" }), { key: "Enter" });
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改并离开" }));
  });
  expect(await screen.findByLabelText("env")).toHaveValue("");
  expect(router.state.location.pathname).toBe("/env/profiles");
  await act(async () => {
    await router.navigate(-1);
  });
  expect(await screen.findByRole("tab", { name: "项目管理" })).toHaveAttribute("data-state", "active");
  expect(screen.getByLabelText("env-projects")).toHaveValue("");
});
