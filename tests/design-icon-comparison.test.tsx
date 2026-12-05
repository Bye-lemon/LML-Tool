import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import DesignIconComparisonPage from "@/pages/DesignIconComparisonPage";

afterEach(cleanup);

it("shows Lucide and Segoe candidates with codepoints and a fallback notice", async () => {
  render(<DesignIconComparisonPage />);
  expect(screen.getByRole("heading", { name: "业务图标规范" })).toBeInTheDocument();
  expect(screen.getByRole("rowheader", { name: "EC2 机器" })).toBeInTheDocument();
  expect(screen.getByText(/U\+E950 · Server/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/未检测到 Segoe Fluent Icons|正在检查/));
  expect(screen.getByRole("button", { name: "24px" })).toHaveAttribute("aria-pressed", "false");
});
