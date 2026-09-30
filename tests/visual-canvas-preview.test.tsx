import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("exposes the rendered canvas as a named image", () => {
  const putImageData = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    putImageData,
  } as unknown as CanvasRenderingContext2D);

  render(<VisualCanvasPreview imageData={new ImageData(1, 1)} canvasLabel="图像差异结果" />);

  expect(screen.getByRole("img", { name: "图像差异结果" })).toBeVisible();
  expect(putImageData).toHaveBeenCalledOnce();
});
