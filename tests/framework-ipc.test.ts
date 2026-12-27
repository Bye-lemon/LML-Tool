import { beforeEach, expect, it, vi } from "vitest";
import { readVectorPages } from "@/lib/vector-pages";
import { asCommandError, invokeCommand } from "@/lib/command-error";
const mock = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock.invoke }));
beforeEach(() => {
  mock.invoke.mockReset();
});
const collection = { id: "a", count: 2 };
const page = (nextOffset: number | null, snapshot = "v1") => ({
  collection,
  rows: [{ line: nextOffset === 1 ? 1 : 2 }],
  nextOffset,
  snapshot,
});
it("assembles ordered pages and passes the first snapshot to subsequent reads", async () => {
  mock.invoke.mockResolvedValueOnce(page(1)).mockResolvedValueOnce(page(null));
  const result = await readVectorPages("a", new AbortController().signal);
  expect(result.rows.map((row) => row.line)).toEqual([1, 2]);
  expect(mock.invoke).toHaveBeenLastCalledWith("nlp_vector_page", { id: "a", offset: 1, snapshot: "v1" }, undefined);
});
it("rejects stale snapshots, invalid cursors and incomplete results", async () => {
  for (const second of [page(null, "changed"), page(1), { ...page(null), rows: [] }]) {
    mock.invoke.mockReset().mockResolvedValueOnce(page(1)).mockResolvedValueOnce(second);
    await expect(readVectorPages("a", new AbortController().signal)).rejects.toThrow();
  }
});
it("does not continue requesting pages after a route abort", async () => {
  const controller = new AbortController();
  mock.invoke.mockImplementationOnce(async () => {
    controller.abort();
    return page(1);
  });
  await expect(readVectorPages("a", controller.signal)).rejects.toThrow();
  expect(mock.invoke).toHaveBeenCalledOnce();
});
it("preserves structured errors and normalizes legacy failures without exposing object dumps", async () => {
  mock.invoke.mockRejectedValue({ code: "busy", message: "请等待", retryable: true });
  await expect(invokeCommand("work")).rejects.toMatchObject({ code: "busy", message: "请等待", retryable: true });
  expect(asCommandError("旧错误").message).toBe("旧错误");
  expect(asCommandError({ private: "secret" }).message).not.toContain("secret");
});
