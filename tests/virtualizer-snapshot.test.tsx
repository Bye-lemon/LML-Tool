import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VirtualScrollList } from "@/components/layout/VirtualScrollList";

const store = vi.hoisted(() => ({ listeners: new Set<() => void>(), revision: 0, start: 0, size: 200 }));
vi.mock("@tanstack/react-virtual", async () => {
  const { useSyncExternalStore } = await import("react");
  // A stable instance with mutable internals reproduces the library interoperability contract.
  const instance = {
    getVirtualItems: () => [
      { index: store.start, key: store.start, start: store.start * 20, end: (store.start + 1) * 20, size: 20, lane: 0 },
    ],
    getTotalSize: () => store.size,
    measureElement: vi.fn(),
    scrollToIndex: vi.fn(),
  };
  return {
    useVirtualizer: () => {
      useSyncExternalStore(
        (listener) => {
          store.listeners.add(listener);
          return () => {
            store.listeners.delete(listener);
          };
        },
        () => store.revision,
      );
      return instance;
    },
  };
});
afterEach(cleanup);

it("refreshes compiled consumers when a stable virtualizer changes its range and size", () => {
  store.start = 0;
  store.size = 200;
  store.revision = 0;
  const view = render(
    <VirtualScrollList
      items={Array.from({ length: 60 }, (_, index) => `row ${index}`)}
      estimateSize={20}
      getKey={(item) => item}
      renderItem={(item) => <span>{item}</span>}
    />,
  );
  expect(screen.getByText("row 0")).toBeInTheDocument();
  expect(view.container.querySelector('[data-index="0"]')?.parentElement).toHaveStyle({ height: "200px" });
  act(() => {
    store.start = 5;
    store.size = 320;
    store.revision++;
    for (const listener of store.listeners) listener();
  });
  expect(screen.queryByText("row 0")).not.toBeInTheDocument();
  expect(screen.getByText("row 5")).toBeInTheDocument();
  expect(view.container.querySelector('[data-index="5"]')?.parentElement).toHaveStyle({ height: "320px" });
});
