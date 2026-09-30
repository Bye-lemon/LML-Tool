import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ImageDiffPage from "@/pages/ImageDiffPage";
import { resetVisualWorkspace, visualValueSetter } from "@/lib/visual/workspace";

beforeEach(resetVisualWorkspace);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetVisualWorkspace();
});

it("announces size-policy errors and names each image preview", async () => {
  const putImageData = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    putImageData,
  } as unknown as CanvasRenderingContext2D);
  visualValueSetter<ImageData | null>("image-diff", "imageA", null)(new ImageData(2, 2));
  visualValueSetter<ImageData | null>("image-diff", "imageB", null)(new ImageData(3, 2));
  visualValueSetter<string | null>("image-diff", "labelA", null)("same.png");
  visualValueSetter<string | null>("image-diff", "labelB", null)("same.png");

  render(<ImageDiffPage />);

  expect(await screen.findByRole("status")).toHaveTextContent("尺寸不一致");
  expect(screen.getByRole("img", { name: "图 A 基准图像" })).toBeVisible();
  expect(screen.getByRole("img", { name: "图 B 待比较图像" })).toBeVisible();
  expect(screen.getByRole("button", { name: "图 A · same.png" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "图 B · same.png" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "清除" }));
  expect(screen.getByRole("button", { name: "选择图 A" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "选择图 B" })).toBeEnabled();
});
