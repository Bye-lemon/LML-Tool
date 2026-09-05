import { beforeEach, expect, it, vi } from "vitest";
import { downloadCodeStats } from "@/lib/code-stats";
const mocks = vi.hoisted(() => ({ save: vi.fn(), allow: vi.fn(), write: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("@/lib/tools-constants", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/tauri-commands", () => ({ syncFileSaveAllowlist: mocks.allow, writeTextToFile: mocks.write }));
vi.mock("@/lib/feedback", () => ({ notifyOperationSuccess: mocks.success, notifyOperationError: mocks.error }));
beforeEach(() => {
  vi.resetAllMocks();
});
it("uses the native selected path and authorizes it before writing", async () => {
  mocks.save.mockResolvedValue("D:\\reports\\统计.csv");
  await downloadCodeStats("\uFEFFcsv", "stats.csv", "text/csv");
  expect(mocks.allow).toHaveBeenCalledWith("D:\\reports\\统计.csv");
  expect(mocks.write).toHaveBeenCalledWith("\uFEFFcsv", "D:\\reports\\统计.csv");
  expect(mocks.allow.mock.invocationCallOrder[0]).toBeLessThan(mocks.write.mock.invocationCallOrder[0]!);
});
it("does not write when the save dialog is cancelled or authorization fails", async () => {
  mocks.save.mockResolvedValueOnce(null);
  await downloadCodeStats("{}", "stats.json", "application/json");
  expect(mocks.write).not.toHaveBeenCalled();
  mocks.save.mockResolvedValue("D:\\stats.json");
  mocks.allow.mockRejectedValue(new Error("denied"));
  await downloadCodeStats("{}", "stats.json", "application/json");
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalled();
});
