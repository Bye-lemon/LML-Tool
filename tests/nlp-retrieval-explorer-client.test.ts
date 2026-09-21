import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/command-error", () => ({ invokeCommand: mocks.invoke }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage?: (id: number) => void;
  },
}));
import { exploreRetrieval, type RetrievalRequest, type RetrievalResult } from "@/lib/nlp-retrieval-explorer";
beforeEach(() => mocks.invoke.mockReset());
it("cancels a native task when its ID arrives after the abort and rejects late success", async () => {
  let finish!: (result: RetrievalResult) => void;
  let channel!: { onmessage: (id: number) => void };
  mocks.invoke.mockImplementation((command, args) => {
    if (command !== "nlp_retrieval_explore") return Promise.resolve(true);
    channel = args.onTask;
    return new Promise<RetrievalResult>((resolve) => {
      finish = resolve;
    });
  });
  const controller = new AbortController();
  const pending = exploreRetrieval({} as RetrievalRequest, controller.signal);
  controller.abort();
  channel.onmessage(42);
  expect(mocks.invoke).toHaveBeenCalledWith("task_cancel", { id: 42 });
  finish({} as RetrievalResult);
  await expect(pending).rejects.toThrow();
});
it("never dispatches an already aborted exploration", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(exploreRetrieval({} as RetrievalRequest, controller.signal)).rejects.toThrow();
  expect(mocks.invoke).not.toHaveBeenCalled();
});
