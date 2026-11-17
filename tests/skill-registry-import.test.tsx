import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ImportCandidate, ImportReport, LinkReport, RegistryTarget } from "@/lib/skill-registry/api";
import { DistributeDialog } from "@/pages/agent/skills/DistributeDialog";
import { ImportDialog } from "@/pages/agent/skills/ImportDialog";

const invoke = vi.hoisted(() => vi.fn());
const notifications = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/command-error", async (original) => ({ ...(await original<object>()), invokeCommand: invoke }));
vi.mock("@/lib/toast", () => ({ toast: notifications }));

afterEach(cleanup);
beforeEach(() => {
  invoke.mockReset();
  notifications.success.mockReset();
  notifications.info.mockReset();
  notifications.error.mockReset();
});

function candidate(over: Partial<ImportCandidate>): ImportCandidate {
  return {
    harnessId: "claude",
    harnessLabel: "Claude Code",
    skillsDir: "C:\\Users\\me\\.claude\\skills",
    name: "alpha",
    path: "C:\\Users\\me\\.claude\\skills\\alpha",
    hasSkillFile: true,
    isLink: false,
    linkTarget: null,
    files: 2,
    bytes: 32,
    frontmatterName: "alpha",
    description: "说明",
    nameValid: true,
    duplicateInRegistry: false,
    duplicateClass: null,
    eligible: true,
    reason: null,
    ...over,
  };
}

const report: ImportReport = {
  dryRun: false,
  actions: [{ name: "alpha", ok: true, action: "import", message: "已导入 local/alpha（2 个文件）" }],
  imported: 1,
  conflicts: 0,
  failed: 0,
};

const targets: RegistryTarget[] = [
  { id: "ai4se", label: "AI4SE", path: "C:\\Users\\me\\.ai4se\\skills", exists: true },
  { id: "codex", label: "Codex", path: "C:\\Users\\me\\.codex\\skills", exists: true },
  { id: "claude", label: "Claude Code", path: "C:\\Users\\me\\.claude\\skills", exists: true },
  { id: "workbuddy", label: "WorkBuddy", path: "C:\\Users\\me\\.workbuddy\\skills", exists: false },
  { id: "opencode", label: "OpenCode", path: "C:\\Users\\me\\.config\\opencode\\skills", exists: true },
];

function renderDialog(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>,
  );
}

it("lists import candidates by harness and blocks names already in the registry", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command !== "skill_registry_import_candidates") throw new Error(`unexpected ${command}`);
    return [
      candidate({}),
      candidate({
        name: "beta",
        duplicateInRegistry: true,
        duplicateClass: "vendor",
        eligible: false,
        reason: "仓库已存在同名技能：beta（vendor）",
      }),
      candidate({
        harnessId: "workbuddy",
        harnessLabel: "WorkBuddy",
        name: "gamma",
        path: "C:\\Users\\me\\.workbuddy\\skills\\gamma",
      }),
    ];
  });

  renderDialog(<ImportDialog open onOpenChange={() => {}} onCompleted={() => {}} />);

  expect(await screen.findByRole("checkbox", { name: "Claude Code/alpha" })).toBeEnabled();
  expect(screen.getByRole("checkbox", { name: "WorkBuddy/gamma" })).toBeEnabled();
  expect(screen.getByRole("checkbox", { name: "Claude Code/beta" })).toBeDisabled();
  expect(screen.getByText("仓库已有同名")).toBeVisible();
  expect(screen.getByText("仓库已存在同名技能：beta（vendor）")).toBeVisible();
});

it("imports the checked candidates and shows every result", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "skill_registry_import_candidates") return [candidate({}), candidate({ name: "beta" })];
    if (command === "skill_registry_import") return report;
    throw new Error(`unexpected ${command}`);
  });
  const completed = vi.fn();

  renderDialog(<ImportDialog open onOpenChange={() => {}} onCompleted={completed} />);

  fireEvent.click(await screen.findByRole("checkbox", { name: "Claude Code/beta" }));
  fireEvent.click(screen.getByRole("button", { name: "导入 1 个" }));

  await waitFor(() => expect(screen.getByText("已导入 local/alpha（2 个文件）")).toBeVisible());
  expect(invoke).toHaveBeenCalledWith("skill_registry_import", {
    req: { harnessId: "claude", names: ["beta"], dryRun: false },
  });
  expect(completed).toHaveBeenCalledOnce();
  expect(notifications.success).toHaveBeenCalledWith("导入完成", "导入 1 · 冲突 0 · 失败 0");
});

it("disables distribute targets whose skills directory is missing and leaves them out of the preview", async () => {
  const linkReport: LinkReport = {
    dryRun: true,
    actions: [],
    created: 0,
    repointed: 0,
    skipped: 0,
    conflicts: 0,
    failed: 0,
    removed: 0,
  };
  invoke.mockImplementation(async (command: string) => {
    if (command !== "skill_registry_link") throw new Error(`unexpected ${command}`);
    return linkReport;
  });

  renderDialog(
    <DistributeDialog
      open
      onOpenChange={() => {}}
      targets={targets}
      names={["alpha"]}
      allSkillNames={["alpha"]}
      onCompleted={() => {}}
    />,
  );

  const group = screen.getByRole("group", { name: "目标" });
  const boxes = within(group).getAllByRole("checkbox");
  expect(boxes).toHaveLength(5);
  expect(boxes[0]).toBeEnabled();
  expect(boxes[3]).toBeDisabled();
  expect(within(group).getByText("技能目录不存在，分发会跳过")).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "预演" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("skill_registry_link", {
      req: { names: ["alpha"], targets: ["ai4se", "codex", "claude", "opencode"], dryRun: true },
    }),
  );
});
