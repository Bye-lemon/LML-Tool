import { useRef } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useG6Graph } from "@/components/graphs/useG6Graph";

const fake = vi.hoisted(() => ({
  created: vi.fn(),
  destroyed: vi.fn(),
  resized: vi.fn(),
  events: new Map<string, (event: { target: { id: string } }) => void>(),
}));
vi.mock("@antv/g6", () => ({
  Graph: class {
    constructor() {
      fake.created();
    }
    on(name: string, callback: (event: { target: { id: string } }) => void) {
      fake.events.set(name, callback);
    }
    setSize(...args: unknown[]) {
      fake.resized(...args);
    }
    destroy() {
      fake.destroyed();
    }
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  fake.events.clear();
});

it("updates one graph instance, dispatches node selection and releases it on unmount", async () => {
  const sync = vi.fn(async () => {});
  const select = vi.fn();
  function Harness({ revision }: { revision: number }) {
    const host = useRef<HTMLDivElement>(null);
    useG6Graph({ host, revision, options: () => ({}), synchronize: sync, onSelect: select });
    return <div ref={host} />;
  }
  const view = render(<Harness revision={1} />);
  await waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
  view.rerender(<Harness revision={2} />);
  await waitFor(() => expect(sync).toHaveBeenCalledTimes(2));
  fake.events.get("node:click")?.({ target: { id: "module" } });
  expect(select).toHaveBeenCalledWith("module");
  expect(fake.created).toHaveBeenCalledTimes(1);
  view.unmount();
  await waitFor(() => expect(fake.destroyed).toHaveBeenCalledTimes(1));
});
