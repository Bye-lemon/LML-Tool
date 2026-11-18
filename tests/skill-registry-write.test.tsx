import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  AddUpstreamReport,
  BaselineReport,
  ImportReport,
  RegistrySnapshot,
  SkillInfo,
  UpdateReport,
} from "@/lib/skill-registry/api";
import { AddUpstreamDialog, UPSTREAM_LICENSE_CONFIRM } from "@/pages/agent/skills/AddUpstreamDialog";
import { ImportPathDialog } from "@/pages/agent/skills/ImportPathDialog";
import SkillManagementPage from "@/pages/agent/skills/SkillManagementPage";
import { UpstreamTable } from "@/pages/agent/skills/UpstreamTable";
import { groupUpstreams } from "@/pages/agent/skills/labels";

const invoke = vi.hoisted(() => vi.fn());
const notifications = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
const confirm = vi.hoisted(() => vi.fn());
const openUrl = vi.hoisted(() => vi.fn());

vi.mock("@/lib/command-error", async (original) => ({ ...(await original<object>()), invokeCommand: invoke }));
vi.mock("@/lib/toast", () => ({ toast: notifications }));
vi.mock("@/lib/tauri-commands", () => ({ openUrl }));
vi.mock("@/lib/tools-constants", async (original) => ({
  ...(await original<object>()),
  isTauriRuntime: () => true,
}));
vi.mock("@/components/layout/ConfirmProvider", () => ({
  useModals: () => ({ showConfirm: confirm, showAlert: vi.fn(), showPrompt: vi.fn() }),
}));

afterEach(cleanup);
beforeEach(() => {
  invoke.mockReset();
  notifications.success.mockReset();
  notifications.info.mockReset();
  notifications.error.mockReset();
  confirm.mockReset();
  openUrl.mockReset();
  openUrl.mockResolvedValue(undefined);
});

function skill(over: Partial<SkillInfo> = {}): SkillInfo {
  return {
    name: "alpha",
    class: "vendor",
    path: "C:\\skills\\vendor\\alpha",
    description: "说明",
    version: "1.0.0",
    files: 2,
    bytes: 120,
    sha256: "a".repeat(64),
    locked: { sha256: "b".repeat(64), files: 1, bytes: 60, migratedAt: "2026-11-01", upstreamRef: "main" },
    drift: false,
    source: null,
    links: [],
    issues: 0,
    warnings: 0,
    ...over,
  };
}

function snapshot(skills: SkillInfo[], warning: string | null = null): RegistrySnapshot {
  return {
    config: { root: "C:\\skills", rootExists: true, targets: [], warning },
    counts: {
      total: skills.length,
      own: 0,
      vendor: skills.length,
      local: 0,
      linked: 0,
      issues: 0,
      warnings: 0,
    },
    skills,
    issues: [],
  };
}

const baselineReport: BaselineReport = {
  actions: [
    {
      name: "alpha",
      ok: true,
      message: "已记录基线",
      beforeFiles: 1,
      beforeBytes: 60,
      afterFiles: 2,
      afterBytes: 120,
    },
  ],
  recorded: 1,
  failed: 0,
};

it("passes every upstream field and blocks submit until the license is confirmed", async () => {
  const report: AddUpstreamReport = {
    name: "alpha",
    url: "https://github.com/acme/skills",
    path: "tools/alpha",
    upstreamRef: "abc123",
    files: 3,
    bytes: 2048,
  };
  invoke.mockResolvedValue(report);
  const completed = vi.fn();

  render(<AddUpstreamDialog open onOpenChange={() => {}} onCompleted={completed} />);

  fireEvent.change(screen.getByLabelText("仓库地址"), { target: { value: "  https://github.com/acme/skills  " } });
  fireEvent.change(screen.getByLabelText("子路径"), { target: { value: "tools/alpha" } });
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "alpha" } });
  fireEvent.change(screen.getByLabelText("许可"), { target: { value: "MIT" } });
  fireEvent.change(screen.getByLabelText("ref"), { target: { value: "v1.2.0" } });

  const submit = screen.getByRole("button", { name: "添加上游" });
  expect(submit).toBeDisabled();

  fireEvent.click(screen.getByRole("checkbox", { name: UPSTREAM_LICENSE_CONFIRM }));
  expect(submit).toBeEnabled();

  fireEvent.click(submit);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("skill_registry_add_upstream", {
      req: {
        url: "https://github.com/acme/skills",
        path: "tools/alpha",
        name: "alpha",
        license: "MIT",
        reference: "v1.2.0",
      },
    }),
  );
  expect(await screen.findByText(/3 个文件/)).toBeVisible();
  expect(completed).toHaveBeenCalledOnce();
});

it("imports a local directory and lists every result", async () => {
  const report: ImportReport = {
    dryRun: false,
    actions: [
      { name: "alpha", ok: true, action: "import", message: "已导入 local/alpha（2 个文件）" },
      { name: "beta", ok: false, action: "duplicate-name", message: "仓库已存在同名技能：beta（vendor）" },
    ],
    imported: 1,
    conflicts: 1,
    failed: 0,
  };
  invoke.mockResolvedValue(report);
  const completed = vi.fn();

  render(<ImportPathDialog open onOpenChange={() => {}} onCompleted={completed} />);

  fireEvent.change(screen.getByLabelText("本地目录路径"), { target: { value: "D:\\drop\\alpha" } });
  fireEvent.click(screen.getByRole("button", { name: "导入" }));

  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("skill_registry_import_path", {
      req: { source: "D:\\drop\\alpha", name: null, dryRun: false },
    }),
  );
  expect(await screen.findByText("已导入 local/alpha（2 个文件）")).toBeVisible();
  expect(screen.getByText("仓库已存在同名技能：beta（vendor）")).toBeVisible();
  expect(screen.getByText(/导入 1 · 冲突 1 · 失败 0/)).toBeVisible();
  expect(completed).toHaveBeenCalledOnce();
});

it("groups skills by upstream repository and keeps local skills in one group", () => {
  const skills = [
    skill({
      name: "alpha",
      source: { owner: null, url: "https://github.com/acme/skills", path: "tools/alpha", license: "MIT", note: null },
    }),
    skill({
      name: "beta",
      class: "own",
      source: { owner: null, url: "https://github.com/acme/skills", path: "tools/beta", license: "MIT", note: null },
    }),
    skill({
      name: "gamma",
      source: { owner: null, url: "https://github.com/other/repo.git", path: ".", license: "Apache-2.0", note: null },
    }),
    skill({ name: "local-one", class: "local", source: null }),
    skill({
      name: "local-two",
      class: "local",
      source: { owner: "registry", url: null, path: null, license: "—", note: null },
    }),
  ];

  render(<UpstreamTable groups={groupUpstreams(skills)} />);

  const acmeRow = screen.getByText("acme/skills").closest("tr");
  expect(acmeRow).not.toBeNull();
  expect(within(acmeRow!).getByText("2")).toBeVisible();
  expect(within(acmeRow!).getByText("MIT")).toBeVisible();
  expect(within(acmeRow!).getByText("tools/alpha、tools/beta")).toBeVisible();
  expect(within(acmeRow!).getByText("alpha、beta")).toBeVisible();

  expect(screen.getByText("other/repo")).toBeVisible();

  const localRow = screen.getByText("本机").closest("tr");
  expect(localRow).not.toBeNull();
  expect(within(localRow!).getByText("2")).toBeVisible();
  expect(within(localRow!).getByText("local-one、local-two")).toBeVisible();

  const link = screen.getByRole("button", { name: "打开 acme/skills" });
  expect(link).toBeVisible();
  fireEvent.click(link);
  expect(openUrl).toHaveBeenCalledWith("https://github.com/acme/skills");
});

it("records the baseline for a drifted skill after confirmation", async () => {
  confirm.mockResolvedValue(true);
  invoke.mockImplementation(async (command: string) => {
    if (command === "skill_registry_snapshot") return snapshot([skill({ name: "alpha", drift: true })]);
    if (command === "skill_registry_record_baseline") return baselineReport;
    throw new Error(`unexpected ${command}`);
  });

  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SkillManagementPage />
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "alpha" }));
  fireEvent.click(await screen.findByRole("button", { name: "记录基线" }));

  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("skill_registry_record_baseline", { req: { names: ["alpha"] } }),
  );
  await waitFor(() => expect(notifications.success).toHaveBeenCalledWith("已记录基线", "1 → 2 个文件 · 60 B → 120 B"));
});

it("shows the corrupt registry warning and hides it on dismiss", async () => {
  const warning = "覆盖文件无法解析，已备份为 harnesses.json.bak-1760000000，本次按空覆盖处理";
  invoke.mockImplementation(async (command: string) => {
    if (command === "skill_registry_snapshot") return snapshot([skill()], warning);
    throw new Error(`unexpected ${command}`);
  });

  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SkillManagementPage />
    </QueryClientProvider>,
  );

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("注册表配置损坏，已备份并回落到默认目录");
  expect(alert).toHaveTextContent(warning);

  fireEvent.click(within(alert).getByRole("button", { name: "关闭提示" }));

  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("checks upstream updates from the upstream view and marks the repository", async () => {
  const report: UpdateReport = {
    checks: [
      {
        url: "https://github.com/acme/skills",
        name: "alpha",
        status: "update-available",
        localRef: "abc1234",
        remoteRef: "def5678",
        message: "上游有新提交",
      },
    ],
    counts: [
      {
        url: "https://github.com/acme/skills",
        total: 1,
        upToDate: 0,
        updateAvailable: 1,
        unknown: 0,
        unreachable: 0,
      },
    ],
    problem: null,
  };
  invoke.mockImplementation(async (command: string) => {
    if (command === "skill_registry_snapshot") {
      return snapshot([
        skill({
          name: "alpha",
          source: {
            owner: null,
            url: "https://github.com/acme/skills",
            path: "tools/alpha",
            license: "MIT",
            note: null,
          },
        }),
      ]);
    }
    if (command === "skill_registry_check_updates") return report;
    throw new Error(`unexpected ${command}`);
  });

  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SkillManagementPage />
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByRole("radio", { name: "上游" }));
  fireEvent.click(await screen.findByRole("button", { name: "检查更新" }));

  await waitFor(() => expect(invoke).toHaveBeenCalledWith("skill_registry_check_updates"));
  expect(await screen.findByText("可更新 1")).toBeVisible();
  expect(notifications.info).toHaveBeenCalledWith("发现可更新的技能", "1 个技能的上游有新提交");
});
