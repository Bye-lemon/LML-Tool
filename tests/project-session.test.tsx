import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProjectSessionPanel from "@/components/env/ProjectSessionPanel";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { parseSessionArgs, parseSessionVariables } from "@/lib/project-sessions";
const mock = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), preview: vi.fn(), start: vi.fn() }));
vi.mock("@/lib/project-sessions", async (original) => ({
  ...(await original<typeof import("@/lib/project-sessions")>()),
  listProjectSessions: mock.list,
  saveProjectSession: mock.save,
  previewProjectSession: mock.preview,
  startProjectSession: mock.start,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: () => {
    throw new Error("Native calls forbidden");
  },
}));
const profile = {
  id: "mock",
  name: "Mock session",
  directory: "C:\\mock",
  program: "C:\\mock\\app.exe",
  args: ["literal & argument"],
  variables: { TOKEN: "a&b;$(literal)" },
  showConsole: false,
};
const other = {
  ...profile,
  id: "other",
  name: "Other session",
  directory: "C:\\other",
  program: "C:\\other\\app.exe",
};
beforeEach(() => {
  vi.resetAllMocks();
  mock.list.mockResolvedValue([profile]);
  mock.preview.mockImplementation(async (p) => ({ token: "preview-token", profile: p }));
  mock.start.mockResolvedValue({ pid: 123 });
  mock.save.mockResolvedValue([profile]);
});
afterEach(cleanup);
async function mount() {
  render(
    <ConfirmProvider>
      <ProjectSessionPanel />
    </ConfirmProvider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Mock session" }));
}
function renderPanel() {
  render(
    <ConfirmProvider>
      <ProjectSessionPanel />
    </ConfirmProvider>,
  );
}
it("only starts after preview and explicit confirmation, passing one-use token", async () => {
  await mount();
  expect(mock.start).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "预览启动" }));
  expect(await screen.findByText("启动前预览")).toBeInTheDocument();
  expect(mock.preview).toHaveBeenCalledWith(profile);
  expect(mock.start).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "确认启动会话" }));
  expect(mock.start).toHaveBeenCalledWith("preview-token");
  expect(await screen.findByRole("status")).toHaveTextContent("PID 123");
  expect(screen.queryByRole("button", { name: "确认启动会话" })).not.toBeInTheDocument();
});
it("editing invalidates the preview and malformed args never reach the backend", async () => {
  await mount();
  await userEvent.click(screen.getByRole("button", { name: "预览启动" }));
  await screen.findByText("启动前预览");
  fireEvent.change(screen.getByLabelText("参数（JSON 字符串数组）"), { target: { value: "not an array" } });
  expect(screen.queryByText("启动前预览")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "预览启动" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("JSON 字符串数组");
  expect(mock.preview).toHaveBeenCalledTimes(1);
  expect(mock.start).not.toHaveBeenCalled();
});
it("locks repeated starts and reports spawn failure while consuming UI confirmation", async () => {
  let fail!: (e: Error) => void;
  mock.start.mockImplementation(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  await mount();
  await userEvent.click(screen.getByRole("button", { name: "预览启动" }));
  const confirm = await screen.findByRole("button", { name: "确认启动会话" });
  act(() => {
    fireEvent.click(confirm);
    fireEvent.click(confirm);
  });
  expect(mock.start).toHaveBeenCalledOnce();
  await act(async () => fail(new Error("mock spawn denied")));
  expect(screen.getByRole("alert")).toHaveTextContent("mock spawn denied");
  expect(screen.queryByRole("button", { name: "确认启动会话" })).not.toBeInTheDocument();
});
it("saves literals through the config command without starting a process", async () => {
  await mount();
  await userEvent.click(screen.getByRole("button", { name: "保存会话配置" }));
  await waitFor(() => expect(mock.save).toHaveBeenCalledWith(profile));
  expect(mock.start).not.toHaveBeenCalled();
});
it("parses literal env values and rejects duplicate names and non-array arguments", () => {
  expect(parseSessionVariables(" A= value & x\n#comment\nB=x=y")).toEqual({ A: " value & x", B: "x=y" });
  expect(() => parseSessionVariables("KEY=a\nkey=b")).toThrow("重复");
  expect(() => parseSessionArgs('{"cmd":"bad"}')).toThrow("字符串数组");
  expect(parseSessionArgs('["&","$(x)"]')).toEqual(["&", "$(x)"]);
});
it("confirms before replacing an edited session with another saved one", async () => {
  mock.list.mockResolvedValue([profile, other]);
  renderPanel();
  await userEvent.click(await screen.findByRole("button", { name: "Mock session" }));
  fireEvent.change(screen.getByLabelText("会话名称"), { target: { value: "draft name" } });
  await userEvent.click(screen.getByRole("button", { name: "Other session" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText(/当前编辑尚未保存，切换后将丢失/)).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(screen.getByLabelText("会话名称")).toHaveValue("draft name");
  await userEvent.click(screen.getByRole("button", { name: "Other session" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "放弃修改并切换" }));
  expect(screen.getByLabelText("会话名称")).toHaveValue("Other session");
  expect(screen.getByLabelText("项目目录（绝对路径）")).toHaveValue("C:\\other");
});
it("switches saved sessions without prompting when nothing was edited", async () => {
  mock.list.mockResolvedValue([profile, other]);
  renderPanel();
  await userEvent.click(await screen.findByRole("button", { name: "Mock session" }));
  await userEvent.click(screen.getByRole("button", { name: "Other session" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("会话名称")).toHaveValue("Other session");
});
