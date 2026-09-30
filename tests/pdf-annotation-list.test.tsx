import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PdfAnnotationList } from "@/components/pdf/PdfAnnotationList";
import type { AnnotationItem } from "@/pages/PdfViewerPage";

afterEach(cleanup);

const annotations: AnnotationItem[] = [
  { pageNum: 2, subtype: "Highlight", contents: "关键段落", id: "first", annotation: {} },
  { pageNum: 5, subtype: "Text", contents: "复核意见", id: "second", annotation: {} },
];

it("exposes named annotation list positions and selected items to assistive technology", () => {
  render(<PdfAnnotationList annotations={annotations} selectedIndex={1} onSelect={() => {}} />);

  const region = screen.getByRole("region", { name: "PDF 注释列表，可键盘滚动" });
  const list = within(region).getByRole("list", { name: "PDF 注释" });
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveAttribute("aria-posinset", "1");
  expect(items[0]).toHaveAttribute("aria-setsize", "2");
  expect(within(items[1]).getByRole("button")).toHaveAttribute("aria-pressed", "true");
});

it("makes long virtualized annotation lists keyboard scrollable", () => {
  const manyAnnotations: AnnotationItem[] = Array.from({ length: 51 }, (_, index) => ({
    pageNum: index + 1,
    subtype: "Text",
    contents: "注释 " + (index + 1),
    id: "annotation-" + (index + 1),
    annotation: {},
  }));
  render(<PdfAnnotationList annotations={manyAnnotations} selectedIndex={0} onSelect={() => {}} />);

  const region = screen.getByRole("region", { name: "PDF 注释列表，可键盘滚动" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveAttribute("aria-describedby", "pdf-annotation-scroll-hint");
  expect(region).toHaveClass("focus-windows");
  expect(screen.getByText(/聚焦注释列表后可用方向键或 PageUp \/ PageDown 滚动/)).toBeInTheDocument();
  region.focus();
  expect(region).toHaveFocus();
});
