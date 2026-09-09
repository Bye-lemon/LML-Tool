import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PdfAnnotationList } from "@/components/pdf/PdfAnnotationList";
afterEach(() => {
  cleanup();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("virtualizes large annotation sets against its own scrolling viewport", () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(280);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    height: 96,
    width: 280,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 280,
    bottom: 96,
    toJSON: () => ({}),
  });
  const annotations = Array.from({ length: 1000 }, (_, i) => ({
    pageNum: i + 1,
    id: String(i),
    subtype: "Text",
    contents: `Annotation ${i}`,
    annotation: {},
  }));
  const select = vi.fn();
  render(<PdfAnnotationList annotations={annotations} selectedIndex={-1} onSelect={select} />);
  const viewport = screen.getByLabelText("PDF 注释滚动列表");
  expect(screen.getByText("Annotation 0")).toBeInTheDocument();
  expect(within(viewport).getAllByRole("button").length).toBeLessThan(20);
  viewport.scrollTop = 10000;
  fireEvent.scroll(viewport);
  act(() => vi.runOnlyPendingTimers());
  expect(screen.queryByText("Annotation 0")).not.toBeInTheDocument();
  expect(within(viewport).getAllByRole("button").length).toBeLessThan(20);
  fireEvent.click(within(viewport).getAllByRole("button")[0]);
  expect(select.mock.calls[0][0]).toBeGreaterThan(0);
});
