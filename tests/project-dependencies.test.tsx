import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProjectDependenciesPage from "@/pages/toolchains/ProjectDependenciesPage";

const api = vi.hoisted(() => ({ preview: vi.fn(), start: vi.fn(), list: vi.fn(), scan: vi.fn(), cancel: vi.fn() }));
vi.mock("@/lib/project-dependencies", async (original) => ({
  ...(await original<typeof import("@/lib/project-dependencies")>()),
  previewProjectDependencies: api.preview,
  startProjectDependencies: api.start,
  listProjectDependencyOperations: api.list,
  scanProjectDependencies: api.scan,
  cancelProjectDependencyOperation: api.cancel,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([]);
  api.preview.mockResolvedValue({
    token: "one-use-plan",
    project: "C:/project",
    python: "C:/project/.venv/Scripts/python.exe",
    command: ["python", "-m", "pip", "install", "pkg"],
    impact: "将替换依赖",
    dryRun: "Would install pkg",
  });
  api.start.mockResolvedValue({
    id: "one-use-plan",
    project: "C:/project",
    action: "install",
    status: "running",
    output: "",
    exitCode: null,
    startedAtMs: 1,
  });
});
afterEach(cleanup);
function enterTarget() {
  fireEvent.change(screen.getByLabelText("项目目录"), { target: { value: "C:/project" } });
  fireEvent.change(screen.getByLabelText("Python 解释器"), {
    target: { value: "C:/project/.venv/Scripts/python.exe" },
  });
  fireEvent.change(screen.getByLabelText(/包规格/), { target: { value: "pkg" } });
}
it("requires a successful dry run and separate confirmation, using only the issued token", async () => {
  render(<ProjectDependenciesPage />);
  enterTarget();
  expect(screen.queryByRole("button", { name: "确认上述影响并执行" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "运行 Dry run" }));
  const confirm = await screen.findByRole("button", { name: "确认上述影响并执行" });
  expect(api.start).not.toHaveBeenCalled();
  expect(api.preview).toHaveBeenCalledWith(
    expect.objectContaining({ python: "C:/project/.venv/Scripts/python.exe", project: "C:/project", packages: "pkg" }),
  );
  fireEvent.click(confirm);
  await waitFor(() => expect(api.start).toHaveBeenCalledWith("one-use-plan"));
});
it("invalidates the visible confirmation when the interpreter changes", async () => {
  render(<ProjectDependenciesPage />);
  enterTarget();
  fireEvent.click(screen.getByRole("button", { name: "运行 Dry run" }));
  await screen.findByRole("button", { name: "确认上述影响并执行" });
  fireEvent.change(screen.getByLabelText("Python 解释器"), { target: { value: "C:/other/python.exe" } });
  expect(screen.queryByRole("button", { name: "确认上述影响并执行" })).not.toBeInTheDocument();
  expect(api.start).not.toHaveBeenCalled();
});
it("does not offer execution when dry run fails", async () => {
  api.preview.mockRejectedValue(new Error("Dry run 失败"));
  render(<ProjectDependenciesPage />);
  enterTarget();
  fireEvent.click(screen.getByRole("button", { name: "运行 Dry run" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Dry run 失败");
  expect(screen.queryByRole("button", { name: "确认上述影响并执行" })).not.toBeInTheDocument();
});
