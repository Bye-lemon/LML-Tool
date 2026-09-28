import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { SectionTabs } from "@/components/settings/SectionTabs";

afterEach(cleanup);

it("moves focus with arrows and navigates only after confirmation", async () => {
  const router = createMemoryRouter(
    [
      {
        path: "/settings",
        element: (
          <SectionTabs
            items={[
              { id: "appearance", label: "外观与操作", content: <p>外观内容</p> },
              { id: "startup", label: "启动与关闭", content: <p>启动内容</p> },
            ]}
          />
        ),
      },
    ],
    { initialEntries: ["/settings"] },
  );
  render(<RouterProvider router={router} />);
  await userEvent.click(screen.getByRole("tab", { name: "外观与操作" }));
  await userEvent.keyboard("{ArrowRight}");
  const next = screen.getByRole("tab", { name: "启动与关闭" });
  expect(next).toHaveFocus();
  expect(next).toHaveAttribute("aria-selected", "false");
  expect(router.state.location.search).toBe("");
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(router.state.location.search).toBe("?tab=startup"));
  expect(screen.getByText("启动内容")).toBeVisible();
});
