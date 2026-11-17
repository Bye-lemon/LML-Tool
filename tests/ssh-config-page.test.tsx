import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SshConfigPage from "@/pages/SshConfigPage";
import type { SshConfigSaveResult, SshConfigSnapshot } from "@/types/ssh-config";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  save: vi.fn(),
  refetch: vi.fn(),
  reveal: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("@/hooks/useSshConfigQueries", () => ({
  useSshConfigQuery: () => mocks.query(),
  useSaveSshConfigMutation: () => ({ mutateAsync: mocks.save }),
}));
vi.mock("@/lib/feedback", () => ({
  notifyOperationSuccess: mocks.success,
  notifyOperationError: mocks.error,
}));
vi.mock("@/lib/tauri-commands", () => ({ revealSshConfigDirectory: mocks.reveal }));
vi.mock("@/components/layout/ConfirmProvider", () => ({
  useModals: () => ({ showConfirm: mocks.confirm }),
}));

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
});
