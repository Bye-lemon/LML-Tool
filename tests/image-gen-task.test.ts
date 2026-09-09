import { describe, expect, it, vi } from "vitest";
import { createImageGenTaskStore, type ImageGenSubmission } from "@/lib/image-gen-task";

vi.mock("@/lib/desktop-tasks", () => ({ setDesktopTask: vi.fn() }));

const submission: ImageGenSubmission = {
  mode: "generate",
  serviceId: "mock",
  serviceLabel: "Mock service",
  model: "mock-model",
  prompt: "test prompt",
  quality: "auto",
  aspectRatio: "auto",
  count: 1,
  background: "auto",
  outputFormat: "png",
  imagePaths: [],
  maskPath: null,
  maskStrokeCount: 0,
};

describe("route independent image request state", () => {
  it("retains an immutable submitted snapshot and blocks duplicate requests until completion", () => {
    let now = 1000;
    const activity = vi.fn();
    const store = createImageGenTaskStore(() => now, activity);
    const request = structuredClone(submission);
    const id = store.start(request);
    request.prompt = "changed later";
    request.imagePaths.push("later.png");
    expect(store.getSnapshot()?.submission).toEqual(submission);
    expect(() => store.start(submission)).toThrow("已有生图任务");
    now = 4000;
    store.succeed(id, 2);
    expect(store.getSnapshot()).toMatchObject({
      state: "succeeded",
      startedAt: 1000,
      finishedAt: 4000,
      resultCount: 2,
    });
    expect(activity.mock.calls).toEqual([[true], [false]]);
    expect(() => store.start(submission)).not.toThrow();
  });

  it("keeps processing without subscribers and new subscribers observe completion", () => {
    const store = createImageGenTaskStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const id = store.start(submission);
    unsubscribe();
    store.succeed(id, 1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()?.state).toBe("succeeded");
  });

  it("records preparation failure and ignores late events from older requests", () => {
    const store = createImageGenTaskStore(() => 2000);
    const first = store.start({ ...submission, mode: "edit", maskStrokeCount: 2 });
    expect(store.getSnapshot()?.state).toBe("preparing");
    store.fail(first, new Error("mock mask export failure"));
    expect(store.getSnapshot()).toMatchObject({ state: "failed", error: "mock mask export failure", finishedAt: 2000 });
    const second = store.start(submission);
    store.succeed(first, 10);
    store.fail(first, "late failure");
    expect(store.getSnapshot()).toMatchObject({ id: second, state: "running", error: null });
  });
});
