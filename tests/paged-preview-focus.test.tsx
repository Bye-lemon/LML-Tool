import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TracePager } from "@/components/agent-trace/TraceCommon";
import { ImageGenPreview } from "@/components/image-gen/ImageGenPreview";

afterEach(cleanup);

it("restores an async trace pager after busy and keeps its first/last boundaries", async () => {
  const change = vi.fn();
  const pager = (offset: number, busy = false) => (
    <TracePager offset={offset} total={100} size={50} busy={busy} onChange={change} />
  );
  const view = render(pager(0));
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  expect(change).toHaveBeenLastCalledWith(50);
  view.rerender(pager(50, true));
  document.body.setAttribute("tabindex", "-1");
  document.body.focus();
  document.body.removeAttribute("tabindex");
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(document.body).toHaveFocus();
  view.rerender(pager(50));
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  expect(change).toHaveBeenLastCalledWith(0);
  view.rerender(pager(0));
  await waitFor(() => expect(next).toHaveFocus());
});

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
