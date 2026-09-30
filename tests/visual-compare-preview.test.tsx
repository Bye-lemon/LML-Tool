import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VisualComparePreview } from "@/components/visual/VisualComparePreview";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("exposes a named comparison image and the active comparison mode", () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const before = new ImageData(1, 1);
  const after = new ImageData(1, 1);

  render(
    <VisualComparePreview
      before={before}
      after={after}
      canvasLabel="滤波前后对比"
      mode="overlay"
      onModeChange={vi.fn()}
    />,
  );

  expect(screen.getByRole("img", { name: "滤波前后对比" })).toBeVisible();
  expect(screen.getByRole("button", { name: "叠加" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "滑杆" })).toHaveAttribute("aria-pressed", "false");
});
