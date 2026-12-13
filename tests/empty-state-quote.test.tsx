import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { EmptyState } from "@/components/layout/EmptyState";

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-windows-reduced-motion");
});

it("shows an optional quotation with its author under the description", () => {
  // The static branch keeps the test about the words, not motion timing.
  document.documentElement.dataset.windowsReducedMotion = "true";
  const { container } = render(
    <EmptyState
      title="还没有配置好"
      description="在这里添加第一个 MCP 服务器。"
      quote="埏埴以为器，当其无，有器之用。"
      quoteBy="老子《道德经》"
    />,
  );

  expect(screen.getByText("在这里添加第一个 MCP 服务器。")).toBeInTheDocument();
  expect(container.querySelector("blockquote")?.textContent).toBe("埏埴以为器，当其无，有器之用。");
  expect(container.querySelector("figcaption")?.textContent).toBe("—— 老子《道德经》");
});

it("renders an empty state without a quotation unchanged", () => {
  const { container } = render(<EmptyState title="暂无数据" description="这里还没有内容。" />);

  expect(screen.getByText("这里还没有内容。")).toBeInTheDocument();
  expect(container.querySelectorAll("figure, blockquote")).toHaveLength(0);
});
