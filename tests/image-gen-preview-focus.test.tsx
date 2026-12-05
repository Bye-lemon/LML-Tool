import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ImageGenPreview } from "@/components/image-gen/ImageGenPreview";

afterEach(cleanup);
it("retains navigation focus in generated image previews without selecting a different image", async () => {
  const change = vi.fn();
  const preview = (index: number) => (
    <ImageGenPreview
      mode="generate"
      results={[
        { b64: "AAAA", output_format: "png" },
        { b64: "BBBB", output_format: "png" },
      ]}
      selectedIndex={index}
      onSelectedIndexChange={change}
      sourceImageSrc={null}
    />
  );
  const view = render(preview(0));
  const next = screen.getByRole("button", { name: "下一张图片" });
  next.focus();
  fireEvent.click(next);
  expect(change).toHaveBeenLastCalledWith(1);
  view.rerender(preview(1));
  const previous = screen.getByRole("button", { name: "上一张图片" });
  await waitFor(() => expect(previous).toHaveFocus());
  expect(screen.getByRole("img", { name: "结果 2" })).toBeInTheDocument();
  expect(change).toHaveBeenCalledTimes(1);
  fireEvent.click(previous);
  view.rerender(preview(0));
  await waitFor(() => expect(next).toHaveFocus());
  expect(change).toHaveBeenCalledTimes(2);
});
