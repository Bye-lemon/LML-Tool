import { createRef } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VirtualScrollList, type VirtualScrollListHandle } from "@/components/layout/VirtualScrollList";
afterEach(cleanup);
it("scrolls short lists within their own container and ignores invalid indexes", () => {
  const controller = createRef<VirtualScrollListHandle>();
  const view = render(
    <VirtualScrollList
      items={["a", "b", "c"]}
      estimateSize={100}
      getKey={(item) => item}
      renderItem={(item) => <div>{item}</div>}
      controllerRef={controller}
      scrollClassName="max-h-32"
    />,
  );
  const parent = view.container.firstElementChild as HTMLElement;
  const target = parent.querySelector('[data-list-index="2"]') as HTMLElement;
  parent.scrollTop = 50;
  parent.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  target.getBoundingClientRect = () => ({ top: 500 }) as DOMRect;
  const scroll = vi.fn();
  parent.scrollTo = scroll;
  act(() => controller.current?.scrollToIndex(2));
  expect(scroll).toHaveBeenCalledWith({ top: 450, behavior: "auto" });
  act(() => {
    controller.current?.scrollToIndex(-1);
    controller.current?.scrollToIndex(3);
    controller.current?.scrollToIndex(Number.NaN);
  });
  expect(scroll).toHaveBeenCalledOnce();
});
