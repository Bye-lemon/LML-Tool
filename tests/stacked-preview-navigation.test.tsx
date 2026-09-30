import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStackedPreviewNavigation } from "@/hooks/useStackedPreviewNavigation";

function Harness({ showTrigger = true, disabled = false }: { showTrigger?: boolean; disabled?: boolean }) {
  const { resultsRef, detailsRef, revealDetails, returnToResults } = useStackedPreviewNavigation();
  return (
    <div>
      <section ref={resultsRef} tabIndex={-1} aria-label="测试结果">
        {showTrigger && (
          <button disabled={disabled} onClick={(event) => revealDetails(event.currentTarget)}>
            预览
          </button>
        )}
      </section>
      <aside ref={detailsRef} tabIndex={-1} aria-label="测试详情">
        <button onClick={returnToResults}>返回结果</button>
      </aside>
      <button>另一个操作</button>
    </div>
  );
}

let frames: FrameRequestCallback[];
let wide: boolean;
beforeEach(() => {
  frames = [];
  wide = false;
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((callback: FrameRequestCallback) => frames.push(callback)),
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("aria-label") === "测试结果") return new DOMRect(0, 0, 320, 400);
    if (this.getAttribute("aria-label") === "测试详情") return new DOMRect(wide ? 340 : 0, wide ? 0 : 420, 320, 200);
    return new DOMRect(0, 0, 100, 36);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("stacked preview navigation", () => {
  it("reveals stacked details and returns focus to the invoking preview button", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "预览" });
    await userEvent.click(trigger);
    act(() => frames[0](0));
    expect(screen.getByRole("complementary", { name: "测试详情" })).toHaveFocus();
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenLastCalledWith({ block: "start", behavior: "smooth" });
    await userEvent.click(screen.getByRole("button", { name: "返回结果" }));
    expect(trigger).toHaveFocus();
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenLastCalledWith({ block: "center", behavior: "smooth" });
  });

  it("keeps focus on the preview button when details are already in the adjacent column", async () => {
    wide = true;
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "预览" });
    await userEvent.click(trigger);
    act(() => frames[0](0));
    expect(trigger).toHaveFocus();
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("does not take focus back after the user has moved to another operation", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "预览" }));
    const other = screen.getByRole("button", { name: "另一个操作" });
    other.focus();
    act(() => frames[0](0));
    expect(other).toHaveFocus();
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("returns to the named result region after the original preview item has been replaced", async () => {
    const rendered = render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "预览" }));
    act(() => frames[0](0));
    rendered.rerender(<Harness showTrigger={false} />);
    await userEvent.click(screen.getByRole("button", { name: "返回结果" }));
    expect(screen.getByRole("region", { name: "测试结果" })).toHaveFocus();
  });

  it("returns to the result region when the original preview button is disabled by pending work", async () => {
    const rendered = render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "预览" }));
    act(() => frames[0](0));
    rendered.rerender(<Harness disabled />);
    await userEvent.click(screen.getByRole("button", { name: "返回结果" }));
    expect(screen.getByRole("region", { name: "测试结果" })).toHaveFocus();
  });

  it("respects reduced motion and cancels a scheduled focus change on unmount", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    const rendered = render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "预览" }));
    act(() => frames[0](0));
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenLastCalledWith({ block: "start", behavior: "auto" });
    await userEvent.click(screen.getByRole("button", { name: "预览" }));
    rendered.unmount();
    expect(cancelAnimationFrame).toHaveBeenCalledWith(2);
  });
});
