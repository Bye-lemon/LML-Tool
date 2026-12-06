import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import ToolConfigLayout from "@/components/layout/ToolConfigLayout";

afterEach(cleanup);

it("names the proxy tabs after the content instead of repeating the page title", () => {
  const router = createMemoryRouter(
    [
      {
        path: "/net/proxy",
        element: <ToolConfigLayout tool="proxy" />,
        children: [
          { index: true, element: <p>代理设置内容</p> },
          { path: "manage", element: <p>规则内容</p> },
        ],
      },
    ],
    { initialEntries: ["/net/proxy"] },
  );
  render(<RouterProvider router={router} />);
  expect(screen.getByRole("heading", { level: 1, name: "本地代理" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "代理设置" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Profile 与排除规则" })).toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "本地代理" })).not.toBeInTheDocument();
});
