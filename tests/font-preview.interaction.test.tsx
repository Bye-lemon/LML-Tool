import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { LayoutRow } from "@/lib/font-lab/types";
import { FontPreview } from "@/components/font-lab/FontPreview";

vi.mock("@/lib/font-lab/export", () => ({ layoutSvg: () => "<svg />" }));

const row: LayoutRow = {
  runs: [],
  width: 640,
  height: 120,
  originX: 0,
  firstBaseline: 48,
  lineStep: 60,
  lineCount: 1,
  latinShift: 0,
  inkOverlap: false,
};

afterEach(cleanup);

it("makes the horizontally scrollable preview focusable and named", () => {
  render(<FontPreview row={row} guides boxes label="共用基线对照" />);

  const preview = screen.getByRole("region", { name: "共用基线对照预览，可用左右方向键滚动，Home 或 End 定位" });
  expect(preview).toHaveAttribute("tabindex", "0");
  expect(preview).toHaveClass("focus-windows");
  expect(screen.getByRole("img", { name: "共用基线对照" })).toBeInTheDocument();
});

it("scrolls the preview with arrow keys and supports Home and End", () => {
  render(<FontPreview row={row} guides boxes label="共用基线对照" />);
  const preview = screen.getByRole("region", { name: "共用基线对照预览，可用左右方向键滚动，Home 或 End 定位" });
  Object.defineProperties(preview, {
    clientWidth: { configurable: true, value: 100 },
    scrollWidth: { configurable: true, value: 400 },
    scrollLeft: { configurable: true, writable: true, value: 0 },
  });

  fireEvent.keyDown(preview, { key: "ArrowRight" });
  expect(preview.scrollLeft).toBe(80);
  fireEvent.keyDown(preview, { key: "End" });
  expect(preview.scrollLeft).toBe(300);
  fireEvent.keyDown(preview, { key: "Home" });
  expect(preview.scrollLeft).toBe(0);
});
