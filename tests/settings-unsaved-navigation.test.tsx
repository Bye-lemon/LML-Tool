import { useState } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { createMemoryRouter, Link, Outlet, RouterProvider, useSearchParams } from "react-router-dom";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { UnsavedChangesProvider } from "@/components/settings/UnsavedChangesProvider";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
function Editor() {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [params, setParams] = useSearchParams();
  useUnsavedChanges(text !== saved);
  return (
    <>
      <input aria-label="配置内容" value={text} onChange={(e) => setText(e.target.value)} />
      <button onClick={() => setSaved(text)}>保存</button>
      <button onClick={() => setParams({ tab: "other" })}>另一选项卡</button>
      <p>{params.get("tab") || "default"}</p>
      <Link to="/done">离开</Link>
    </>
  );
}
function setup() {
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
          { path: "/edit", element: <Editor /> },
          { path: "/done", element: <p>目标页面</p> },
        ],
      },
    ],
    { initialEntries: ["/edit"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}
afterEach(cleanup);
it("cancels navigation without losing the draft, then allows confirmed departure", async () => {
  const router = setup();
  await userEvent.type(screen.getByLabelText("配置内容"), "draft");
  await userEvent.click(screen.getByRole("link", { name: "离开" }));
  expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(router.state.location.pathname).toBe("/edit");
  expect(screen.getByLabelText("配置内容")).toHaveValue("draft");
  await userEvent.click(screen.getByRole("link", { name: "离开" }));
  await userEvent.click(await screen.findByRole("button", { name: "放弃修改并离开" }));
  expect(await screen.findByText("目标页面")).toBeInTheDocument();
});
it("guards tab changes and stops prompting after saving", async () => {
  const router = setup();
  await userEvent.type(screen.getByLabelText("配置内容"), "draft");
  await userEvent.click(screen.getByRole("button", { name: "另一选项卡" }));
  expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(router.state.location.search).toBe("");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  await userEvent.click(screen.getByRole("button", { name: "另一选项卡" }));
  await waitFor(() => expect(router.state.location.search).toBe("?tab=other"));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});
