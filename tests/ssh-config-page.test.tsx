import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SshConfigPage from "@/pages/SshConfigPage";
import { SshHostForm } from "@/components/ssh-config/HostForm";
import { parseSshConfig } from "@/lib/ssh-config";
import type { SshConfigSaveResult, SshConfigSnapshot } from "@/types/ssh-config";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  save: vi.fn(),
  refetch: vi.fn(),
  reveal: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  confirm: vi.fn(),
  open: vi.fn(),
}));

vi.mock("@/hooks/useSshConfigQueries", () => ({
  useSshConfigQuery: (path: string | null) => mocks.query(path),
  useSaveSshConfigMutation: () => ({ mutateAsync: mocks.save }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("@/lib/feedback", () => ({
  notifyOperationSuccess: mocks.success,
  notifyOperationError: mocks.error,
}));
vi.mock("@/lib/tauri-commands", () => ({ revealSshConfigDirectory: mocks.reveal }));
vi.mock("@/components/layout/ConfirmProvider", () => ({
  useModals: () => ({ showConfirm: mocks.confirm }),
}));
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="SSH 配置原文" value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock("@/hooks/useResolvedEditorTheme", () => ({ useResolvedEditorTheme: () => "light" }));

const snapshot: SshConfigSnapshot = {
  path: "C:\\Users\\tester\\.ssh\\config",
  directory: "C:\\Users\\tester\\.ssh",
  exists: true,
  content: [
    "# keep this comment",
    "Host alpha",
    "  HostName 10.0.0.1",
    "  User root",
    "",
    "Host beta",
    "  HostName beta.example.com",
    "  Port 2222",
    "",
  ].join("\n"),
  revision: "rev-1",
  size: 120,
  modifiedMs: 1,
  backupDirectory: "C:\\Users\\tester\\.lml-tool\\backups\\ssh-config",
};

const savedResult: SshConfigSaveResult = {
  status: "saved",
  revision: "rev-2",
  backupPath: "C:\\Users\\tester\\.lml-tool\\backups\\ssh-config\\ssh-config-20260101-000000-000.bak",
  bytes: 121,
  created: false,
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SshConfigPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.query.mockReturnValue({
    data: snapshot,
    isPending: false,
    isError: false,
    error: null,
    refetch: mocks.refetch,
  });
  mocks.save.mockResolvedValue(savedResult);
  mocks.refetch.mockResolvedValue({ data: snapshot, error: null });
  mocks.confirm.mockResolvedValue(true);
  mocks.open.mockResolvedValue(null);
});

afterEach(cleanup);

describe("SshConfigPage", () => {
  it("loads hosts, selects a host and saves an edited field", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { level: 2, name: "alpha" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /beta/ }));
    const hostName = await screen.findByLabelText("主机名（HostName）");
    expect(hostName).toHaveValue("beta.example.com");

    await userEvent.clear(hostName);
    await userEvent.type(hostName, "10.0.0.2");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("保存 SSH 配置")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    const input = mocks.save.mock.calls[0][0] as {
      content: string;
      expectedRevision: string;
      force: boolean;
    };
    expect(input.expectedRevision).toBe("rev-1");
    expect(input.force).toBe(false);
    expect(input.content).toContain("HostName 10.0.0.2");
    expect(input.content).toContain("# keep this comment");
    expect(input.content).toContain("Host beta");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("does not save while the config has a blocking error", async () => {
    mocks.query.mockReturnValue({
      data: { ...snapshot, content: "Host broken\n  Port 70000\n" },
      isPending: false,
      isError: false,
      error: null,
      refetch: mocks.refetch,
    });
    renderPage();

    expect(await screen.findByText("需要先修正错误")).toBeInTheDocument();
    const hostName = await screen.findByLabelText("主机名（HostName）");
    await userEvent.type(hostName, "broken.example.com");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(mocks.error).toHaveBeenCalledWith("还有错误未修正", expect.stringContaining("Port"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("shows the conflict branch and only overwrites after explicit force", async () => {
    mocks.save
      .mockResolvedValueOnce({
        status: "conflict",
        revision: "rev-disk",
        backupPath: null,
        bytes: 99,
        created: false,
      })
      .mockResolvedValueOnce(savedResult);
    renderPage();

    const hostName = await screen.findByLabelText("主机名（HostName）");
    await userEvent.clear(hostName);
    await userEvent.type(hostName, "10.0.0.3");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(await screen.findByText("配置文件已被外部修改")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "重新加载" })).toBeInTheDocument();
    expect(mocks.save).toHaveBeenCalledTimes(1);

    await userEvent.click(within(dialog).getByRole("button", { name: "覆盖保存" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0]).toMatchObject({ force: true });
  });

  it("selects and edits one of several IdentityFile directives", async () => {
    mocks.query.mockReturnValue({
      data: {
        ...snapshot,
        content: ["Host alpha", "  HostName 10.0.0.1", "  IdentityFile ~/.ssh/a", "  IdentityFile ~/.ssh/b", ""].join(
          "\n",
        ),
        revision: "rev-multiple",
      },
      isPending: false,
      isError: false,
      error: null,
      refetch: mocks.refetch,
    });
    renderPage();

    const picker = await screen.findByRole("combobox", { name: "选择要编辑的 IdentityFile" });
    await userEvent.click(picker);
    await userEvent.click(await screen.findByRole("option", { name: /IdentityFile 2/ }));

    const identity = await screen.findByLabelText("私钥（IdentityFile）");
    expect(identity).toHaveValue("~/.ssh/b");
    await userEvent.clear(identity);
    await userEvent.type(identity, "~/.ssh/c");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));

    const content = (mocks.save.mock.calls[0][0] as { content: string }).content;
    expect(content).toContain("IdentityFile ~/.ssh/a");
    expect(content).toContain("IdentityFile ~/.ssh/c");
    expect(content).not.toContain("IdentityFile ~/.ssh/b");
  });

  it("switches to a selected SSH config file", async () => {
    const selectedPath = "C:\\Users\\tester\\.ssh\\config-work";
    mocks.query.mockImplementation((path: string | null) => ({
      data: path
        ? {
            ...snapshot,
            path,
            content: "Host work\n  HostName work.example.com\n",
            revision: "rev-work",
          }
        : snapshot,
      isPending: false,
      isError: false,
      error: null,
      refetch: mocks.refetch,
    }));
    mocks.open.mockResolvedValue(selectedPath);
    renderPage();

    await screen.findByRole("heading", { level: 2, name: "alpha" });
    await userEvent.click(screen.getByRole("button", { name: "选择文件" }));

    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("heading", { level: 2, name: "work" })).toBeInTheDocument();
    expect(mocks.query).toHaveBeenLastCalledWith(selectedPath);
    expect(screen.getByText(selectedPath)).toBeInTheDocument();

    const hostName = await screen.findByLabelText("主机名（HostName）");
    await userEvent.clear(hostName);
    await userEvent.type(hostName, "work.internal");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ path: selectedPath });
  });

  it("keeps the conflict dialog open and disabled while reloading", async () => {
    mocks.save.mockResolvedValueOnce({
      status: "conflict",
      revision: "rev-disk",
      backupPath: null,
      bytes: 99,
      created: false,
    });
    let resolveReload!: (value: unknown) => void;
    mocks.refetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveReload = resolve;
      }),
    );
    renderPage();

    const hostName = await screen.findByLabelText("主机名（HostName）");
    await userEvent.clear(hostName);
    await userEvent.type(hostName, "10.0.0.4");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("配置文件已被外部修改")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "重新加载" }));
    expect(within(dialog).getByRole("button", { name: "正在重新加载…" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "覆盖保存" })).toBeDisabled();

    await act(async () => {
      resolveReload({ data: snapshot, error: null });
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("reflects source-tab edits in the host form", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { level: 2, name: "alpha" })).toBeInTheDocument();
    expect(screen.getByLabelText("主机名（HostName）")).toHaveValue("10.0.0.1");

    await userEvent.click(screen.getByRole("tab", { name: "原文" }));
    const source = screen.getByRole("textbox", { name: "SSH 配置原文" });
    fireEvent.change(source, { target: { value: snapshot.content.replace("10.0.0.1", "10.0.0.9") } });

    await userEvent.click(screen.getByRole("tab", { name: "表单" }));
    expect(await screen.findByLabelText("主机名（HostName）")).toHaveValue("10.0.0.9");
  });

  describe("SshHostForm draft sync", () => {
    const formProps = {
      issues: [],
      onChangeField: vi.fn(),
      onChangePatterns: vi.fn(),
      onDuplicate: vi.fn(),
      onDelete: vi.fn(),
      onShowSource: vi.fn(),
    };
    const hostOf = (content: string) => parseSshConfig(content).hosts[0];
    const baseText = ["Host alpha", "  HostName 10.0.0.1", "  Port 22", ""].join("\n");

    it("takes host field values edited in place in the source text", () => {
      const view = render(<SshHostForm host={hostOf(baseText)} {...formProps} />);
      expect(screen.getByLabelText("主机名（HostName）")).toHaveValue("10.0.0.1");

      const edited = baseText.replace("10.0.0.1", "10.0.0.9").replace("Port 22", "Port 2200");
      view.rerender(<SshHostForm host={hostOf(edited)} {...formProps} />);

      expect(screen.getByLabelText("主机名（HostName）")).toHaveValue("10.0.0.9");
      expect(screen.getByLabelText("端口（Port）")).toHaveValue("2200");
    });

    it("keeps locally typed text when another field changes in the source", async () => {
      const view = render(<SshHostForm host={hostOf(baseText)} {...formProps} />);
      const user = userEvent.setup();
      await user.type(screen.getByLabelText("用户（User）"), "root ");

      // 页面回传的原文值经过 trim，同时另一个字段被原文改掉。
      const edited = baseText
        .replace("  HostName 10.0.0.1", "  HostName 10.0.0.2")
        .replace("  Port 22", "  Port 22\n  User root");
      view.rerender(<SshHostForm host={hostOf(edited)} {...formProps} />);

      expect(screen.getByLabelText("用户（User）")).toHaveValue("root ");
      expect(screen.getByLabelText("主机名（HostName）")).toHaveValue("10.0.0.2");
    });
  });
});
