import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LookScannedPreview } from "@/components/look-scanned/LookScannedPreview";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("provides a named keyboard preview region only after image content exists", () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const props = { pageIndex: 0, pageCount: 1, loading: false, status: "ready", onPageChange: () => {} };
  const view = render(<LookScannedPreview {...props} imageData={null} />);
  expect(screen.queryByRole("region", { name: "扫描件预览区域" })).not.toBeInTheDocument();
  view.rerender(<LookScannedPreview {...props} imageData={new ImageData(320, 480)} />);
  const region = screen.getByRole("region", { name: "扫描件预览区域" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("focus-windows", "min-h-[18rem]");
});

it("keeps navigation focus on an available button at both page boundaries", () => {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
  const props = { imageData: null, pageCount: 2, loading: false, status: "ready" };
  const onPageChange = vi.fn();
  const view = render(<LookScannedPreview {...props} pageIndex={0} onPageChange={onPageChange} />);
  const next = screen.getByRole("button", { name: "下一页" });
  const previous = screen.getByRole("button", { name: "上一页" });
  next.focus();
  fireEvent.click(next);
  expect(onPageChange).toHaveBeenLastCalledWith(1);
  view.rerender(<LookScannedPreview {...props} pageIndex={1} onPageChange={onPageChange} />);
  act(() => frames.splice(0).forEach((callback) => callback(0)));
  expect(next).toBeDisabled();
  expect(previous).toHaveFocus();
  fireEvent.click(previous);
  view.rerender(<LookScannedPreview {...props} pageIndex={0} onPageChange={onPageChange} />);
  act(() => frames.splice(0).forEach((callback) => callback(0)));
  expect(previous).toBeDisabled();
  expect(next).toHaveFocus();
});

it("does not reclaim navigation focus after a user selects another control", () => {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
  const view = render(
    <LookScannedPreview
      imageData={null}
      pageIndex={0}
      pageCount={2}
      loading={false}
      status="ready"
      onPageChange={() => {}}
    />,
  );
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  view.rerender(
    <LookScannedPreview
      imageData={null}
      pageIndex={1}
      pageCount={2}
      loading={false}
      status="ready"
      onPageChange={() => {}}
    />,
  );
  const other = document.createElement("button");
  document.body.append(other);
  other.focus();
  act(() => frames.splice(0).forEach((callback) => callback(0)));
  expect(other).toHaveFocus();
  other.remove();
});

it("announces processing and completion while exposing the preview canvas purpose", () => {
  const view = render(
    <LookScannedPreview
      imageData={null}
      pageIndex={0}
      pageCount={1}
      loading={false}
      status="已就绪 · PDF 1 页 · 300 DPI"
      onPageChange={() => {}}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("已就绪 · PDF 1 页 · 300 DPI");
  expect(view.container.querySelector("canvas")).toHaveAttribute("aria-label", "扫描件效果预览");

  view.rerender(
    <LookScannedPreview
      imageData={null}
      pageIndex={0}
      pageCount={1}
      loading
      status="已加载 PDF · sample.pdf"
      onPageChange={() => {}}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("正在处理…");
});

it("uses the shared icon-button size and disables page navigation at the ends", () => {
  const onPageChange = vi.fn();
  const view = render(
    <LookScannedPreview
      imageData={null}
      pageIndex={0}
      pageCount={3}
      loading={false}
      status="已就绪 · PDF 3 页 · 300 DPI"
      onPageChange={onPageChange}
    />,
  );

  const previous = screen.getByRole("button", { name: "上一页" });
  const next = screen.getByRole("button", { name: "下一页" });
  expect(previous).toBeDisabled();
  expect(previous).toHaveClass("h-9", "w-9");
  expect(next).toHaveClass("h-9", "w-9");
  fireEvent.click(next);
  expect(onPageChange).toHaveBeenCalledWith(1);

  view.rerender(
    <LookScannedPreview
      imageData={null}
      pageIndex={2}
      pageCount={3}
      loading={false}
      status="已就绪 · PDF 3 页 · 300 DPI"
      onPageChange={onPageChange}
    />,
  );
  expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
});
