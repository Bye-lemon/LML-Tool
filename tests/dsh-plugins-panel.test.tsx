import { act, cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { STATE_COPY } from "@/lib/state-copy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DshPluginsPage from "@/pages/DshPluginsPage";
import { PluginDetail } from "@/components/dsh-plugins/PluginDetail";
import { SettingsPanel } from "@/components/dsh-plugins/SettingsPanel";
import { SnapshotList } from "@/components/dsh-plugins/SnapshotList";
import { PluginTable } from "@/components/dsh-plugins/PluginTable";
import { PlanPreview } from "@/components/dsh-plugins/PlanPreview";
import { commitTargets, forgetTarget, selectAll, toggleSelection } from "@/components/dsh-plugins/selection";
import type {
  PluginInventory,
  PluginPlan,
  PluginRow,
  PluginUpdateSettings,
  RollbackCheckpoint,
} from "@/types/dsh-plugins";

const api = vi.hoisted(() => ({
  home: vi.fn(async () => "C:/DSH_HOME"),
  settings: vi.fn(),
  settingsToken: vi.fn(async () => "settings-token"),
  saveSettings: vi.fn(),
  inventory: vi.fn(),
  plan: vi.fn(),
  versions: vi.fn(async () => []),
  applyToken: vi.fn(async () => "apply-token"),
  apply: vi.fn(),
  cancelRun: vi.fn(async () => true),
  rollbackToken: vi.fn(async () => "rollback-token"),
  rollback: vi.fn(),
  snapshots: vi.fn(async () => []),
}));

vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/dsh-plugins-api", () => ({
  getDshHome: api.home,
  getDshPluginSettings: api.settings,
  getDshPluginSettingsToken: api.settingsToken,
  saveDshPluginSettings: api.saveSettings,
  getDshPluginInventory: api.inventory,
  getDshPluginPlan: api.plan,
  getDshPluginVersions: api.versions,
  getDshPluginApplyToken: api.applyToken,
  applyDshPluginUpdates: api.apply,
  cancelDshPluginRun: api.cancelRun,
  getDshPluginRollbackToken: api.rollbackToken,
  rollbackDshPlugins: api.rollback,
  listDshPluginSnapshots: api.snapshots,
}));

afterEach(() => cleanup());

function row(partial: Partial<PluginRow> & { name: string }): PluginRow {
  return {
    versionSpec: "0.0.1",
    installed: "0.0.1",
    latest: "0.0.2",
    source: "npm",
    state: "outdated",
    registry: "https://registry.example/",
    isolationHours: 72,
    publishedAt: "2026-11-30T00:00:00Z",
    note: "",
    ...partial,
  };
}

const rows = [
  row({ name: "dsh-open-artifact" }),
  row({ name: "dsh-context", state: "current", latest: "0.90.0" }),
  row({ name: "dsh-mnemon-source", state: "quarantined", note: "冷却期内 pnpm 会拒绝安装" }),
];

describe("版本选择与勾选的一致性", () => {
  it("取消勾选会丢掉该项的版本选择", () => {
    const targets: Record<string, string> = { "dsh-open-artifact": "0.19.1", "dsh-mnemon": "0.5.58" };
    const next = forgetTarget(targets, "dsh-open-artifact");
    expect(next).toEqual({ "dsh-mnemon": "0.5.58" });
    // 不改动原对象
    expect(targets["dsh-open-artifact"]).toBe("0.19.1");
  });

  it("没有该键时原样返回，避免多余渲染", () => {
    const targets = { "dsh-mnemon": "0.5.58" };
    expect(forgetTarget(targets, "dsh-open-artifact")).toBe(targets);
  });

  it("取消勾选后提交时不再带上该版本", () => {
    let selected = new Set(["dsh-open-artifact", "dsh-mnemon"]);
    let targets: Record<string, string> = { "dsh-open-artifact": "0.19.1", "dsh-mnemon": "0.5.58" };

    selected = toggleSelection(selected, "dsh-open-artifact");
    targets = forgetTarget(targets, "dsh-open-artifact");

    expect(selected.has("dsh-open-artifact")).toBe(false);
    expect(commitTargets(targets, selected)).toEqual({ "dsh-mnemon": "0.5.58" });
  });

  it("取消全选清空勾选，只由调用方清版本表", () => {
    expect(selectAll(rows, false).size).toBe(0);
    expect(selectAll(rows, true)).toEqual(new Set(["dsh-open-artifact"]));
  });
});

describe("PluginTable", () => {
  it("只允许勾选可更新的插件并显示状态", () => {
    const onToggle = vi.fn();
    render(
      <PluginTable
        rows={rows}
        selected={new Set(["dsh-open-artifact"])}
        active={null}
        onActive={() => {}}
        onToggle={onToggle}
        onDetail={() => {}}
        onToggleAll={() => {}}
      />,
    );
    expect(screen.getByText("dsh-open-artifact")).toBeInTheDocument();
    expect(screen.getAllByText("已是最新").length).toBeGreaterThan(0);
    expect(screen.getAllByText("隔离期内").length).toBeGreaterThan(0);

    expect(screen.getByLabelText("勾选 dsh-context")).toBeDisabled();
    const enabled = screen.getByLabelText("勾选 dsh-open-artifact");
    expect(enabled).not.toBeDisabled();
    fireEvent.click(enabled);
    expect(onToggle).toHaveBeenCalledWith("dsh-open-artifact");
  });

  it("指定了目标版本的插件即使不是可更新状态也能勾选", () => {
    const onToggle = vi.fn();
    render(
      <PluginTable
        rows={rows}
        selected={new Set()}
        active={null}
        onActive={() => {}}
        onToggle={onToggle}
        onDetail={() => {}}
        onToggleAll={() => {}}
        targeted={new Set(["dsh-mnemon-source"])}
      />,
    );
    // 隔离期那行默认不可勾选，指定版本后应该放开。
    const checkbox = screen.getByLabelText("勾选 dsh-mnemon-source");
    expect(checkbox).not.toBeDisabled();
    fireEvent.click(checkbox);
    expect(onToggle).toHaveBeenCalledWith("dsh-mnemon-source");
  });

  it("点插件名触发详情回调", () => {
    const onDetail = vi.fn();
    render(
      <PluginTable
        rows={rows}
        selected={new Set()}
        active={null}
        onActive={() => {}}
        onToggle={() => {}}
        onDetail={onDetail}
        onToggleAll={() => {}}
      />,
    );
    fireEvent.click(screen.getByText("dsh-open-artifact"));
    expect(onDetail).toHaveBeenCalledWith("dsh-open-artifact");
  });

  it("清单读取中给加载态，不把正在读取说成没有插件", () => {
    render(
      <PluginTable
        rows={[]}
        loading
        selected={new Set()}
        active={null}
        onActive={() => {}}
        onToggle={() => {}}
        onDetail={() => {}}
        onToggleAll={() => {}}
      />,
    );
    const region = screen.getByText("正在读取插件清单…").closest('[role="status"]');
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("没有可显示的插件")).not.toBeInTheDocument();
  });

  it("筛选到某一类为空时说明是这一类为空", () => {
    render(
      <PluginTable
        rows={[]}
        emptyText="没有可更新的插件"
        selected={new Set()}
        active={null}
        onActive={() => {}}
        onToggle={() => {}}
        onDetail={() => {}}
        onToggleAll={() => {}}
      />,
    );
    expect(screen.getByText("没有可更新的插件")).toBeInTheDocument();
    expect(screen.queryByText("正在读取插件清单…")).not.toBeInTheDocument();
  });
});

describe("PluginDetail", () => {
  it("展示版本、来源与运行中进程", () => {
    render(
      <PluginDetail
        plugin={rows[0]}
        target={undefined}
        onTarget={() => {}}
        minReleaseAgeHours={24}
        profile=""
        processes={[
          {
            name: "dsh-open-artifact",
            pid: 70644,
            port: 4800,
            version: "0.19.1",
            startCommand: "",
            stopCommand: "",
            statusCommand: "",
            selfRestart: true,
            stopNow: true,
          },
        ]}
      />,
    );
    expect(screen.getByText("dsh-open-artifact")).toBeInTheDocument();
    expect(screen.getByText(/pid 70644/)).toBeInTheDocument();
    expect(screen.getByText("npm 私服")).toBeInTheDocument();
  });
});

describe("SnapshotList", () => {
  const snapshots: RollbackCheckpoint[] = [
    { id: ".plugin-backup-20261203-102003", at: "2026-12-03T10:20:03.000+08:00", reason: "更新前自动快照" },
    { id: ".plugin-backup-20261202-183824", at: "2026-12-02T18:38:24.000+08:00", reason: "自动快照" },
  ];

  it("列出快照并允许回滚", () => {
    const onRollback = vi.fn();
    render(<SnapshotList snapshots={snapshots} onRollback={onRollback} />);
    expect(screen.getByText(".plugin-backup-20261203-102003")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /回滚/ })[0]);
    expect(onRollback).toHaveBeenCalledWith(snapshots[0]);
  });

  it("没有快照时给出说明", () => {
    render(<SnapshotList snapshots={[]} onRollback={() => {}} />);
    expect(screen.getAllByText(STATE_COPY.empty.title).length).toBeGreaterThan(0);
  });
});

describe("SettingsPanel", () => {
  const settings: PluginUpdateSettings = {
    profile: "/tmp/profile",
    safeMode: true,
    allowPrerelease: false,
    minReleaseAgeHours: 24,
    stopRuntime: true,
    verifyRuntime: true,
    autoSnapshot: true,
  };

  it("切换开关回传完整设置", () => {
    const onChange = vi.fn();
    render(<SettingsPanel value={settings} onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch", { name: /允许预发布版本/ }));
    expect(onChange).toHaveBeenCalledWith({ ...settings, allowPrerelease: true });
  });

  it("bare 模式不画外层卡片标题", () => {
    render(<SettingsPanel value={settings} onChange={() => {}} bare />);
    expect(screen.queryByText("更新规则")).not.toBeInTheDocument();
    expect(screen.getByLabelText("发布隔离期")).toBeInTheDocument();
  });
});

describe("PlanPreview", () => {
  const plan: PluginPlan = {
    profile: "C:/profile",
    strategy: "pnpm",
    requireFrozen: true,
    changes: [
      {
        name: "dsh-open-artifact",
        current: "0.19.1",
        target: "0.19.2",
        scope: "manifest",
        from: "0.19.1",
        to: "0.19.2",
        reason: "可更新",
      },
    ],
    processes: [
      {
        name: "dsh-open-artifact",
        pid: 70644,
        port: 4800,
        version: "0.19.1",
        startCommand: "",
        stopCommand: "",
        statusCommand: "",
        selfRestart: true,
        stopNow: true,
      },
    ],
    skipped: ["dsh-context 已是最新"],
    notes: [],
    warnings: ["当前 Node 20 不满足部分插件的 engines 要求"],
    system: {
      nodeVersion: "20.1.0",
      nodeOk: false,
      diskFreeBytes: 1024 * 1024 * 1024,
      diskNeededBytes: 1024,
      writable: true,
    },
    command: "pnpm install --frozen-lockfile",
    exitCodeOnApply: 0,
  };

  it("展示变更、停机进程与警告", () => {
    render(<PlanPreview plan={plan} busy={false} />);
    expect(screen.getByText("预演计划")).toBeInTheDocument();
    expect(screen.getByText(/需要停止的进程/)).toBeInTheDocument();
    expect(screen.getByText("当前 Node 20 不满足部分插件的 engines 要求")).toBeInTheDocument();
    expect(screen.getAllByText("0.19.2").length).toBeGreaterThan(0);
    expect(screen.getByText("dsh-context 已是最新")).toBeInTheDocument();
  });

  it("空计划给出提示", () => {
    render(<PlanPreview plan={{ ...plan, changes: [], warnings: [], processes: [] }} busy={false} />);
    expect(screen.getByText("没有可安装的更新。")).toBeInTheDocument();
  });
});

describe("DshPluginsPage", () => {
  const settings: PluginUpdateSettings = {
    profile: "C:/profile",
    safeMode: true,
    allowPrerelease: false,
    minReleaseAgeHours: 24,
    stopRuntime: true,
    verifyRuntime: true,
    autoSnapshot: true,
  };
  const inventory: PluginInventory = {
    profile: "C:/profile",
    rows: [row({ name: "dsh-b" }), row({ name: "dsh-a" })],
    registry: "https://registry.example/",
    pnpm: "pnpm",
    node: "24.1.0",
    dshVersion: "0.90.0",
  };
  const plan: PluginPlan = {
    profile: "C:/profile",
    strategy: "pnpm",
    requireFrozen: true,
    changes: ["dsh-a", "dsh-b"].map((name) => ({
      name,
      current: "0.0.1",
      target: "0.0.2",
      scope: "manifest",
      from: "0.0.1",
      to: "0.0.2",
      reason: "可更新",
    })),
    processes: [],
    skipped: [],
    notes: [],
    warnings: [],
    system: { nodeVersion: "24.1.0", nodeOk: true, diskFreeBytes: 1024, diskNeededBytes: 512, writable: true },
    command: "pnpm install --frozen-lockfile",
    exitCodeOnApply: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    api.settings.mockResolvedValue(settings);
    api.inventory.mockResolvedValue(inventory);
    api.plan.mockResolvedValue(plan);
    api.applyToken.mockResolvedValue("apply-token");
    api.apply.mockResolvedValue({
      ok: true,
      cancelled: false,
      strategy: "pnpm",
      message: "2 个插件已更新并通过校验",
      steps: [],
      snapshot: null,
    });
  });

  it("清单读取中显示加载态，读完后才显示插件与计数", async () => {
    let resolveInventory!: (value: PluginInventory) => void;
    api.inventory.mockImplementation(
      () =>
        new Promise<PluginInventory>((resolve) => {
          resolveInventory = resolve;
        }),
    );
    render(<DshPluginsPage />);
    await waitFor(() => expect(api.inventory).toHaveBeenCalled());
    expect(screen.getByText("正在检查插件版本…")).toBeInTheDocument();
    expect(screen.getByText("正在读取插件清单…").closest("[role='status']")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("没有可显示的插件")).not.toBeInTheDocument();

    await act(async () => {
      resolveInventory(inventory);
    });
    const grid = screen.getByRole("region", { name: "插件清单，可滚动查看" });
    expect(await within(grid).findByText("dsh-a")).toBeInTheDocument();
    expect(screen.queryByText("正在检查插件版本…")).not.toBeInTheDocument();
    expect(screen.getByText(/2 个插件 · 2 可更新 · 已选 2/)).toBeInTheDocument();
  });

  it("确认框列出将安装的插件名与目标版本，取消不安装", async () => {
    render(<DshPluginsPage />);
    const grid = await screen.findByRole("region", { name: "插件清单，可滚动查看" });
    await within(grid).findByText("dsh-a");

    fireEvent.click(screen.getByRole("button", { name: "安装 2 项" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("dsh-a")).toBeInTheDocument();
    expect(within(dialog).getByText("dsh-b")).toBeInTheDocument();
    expect(within(dialog).getAllByText("0.0.1 → 0.0.2")).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.applyToken).not.toHaveBeenCalled();
    expect(api.apply).not.toHaveBeenCalled();
  });

  it("取消再勾选改变顺序后，令牌申请与安装提交的是同一份列表", async () => {
    render(<DshPluginsPage />);
    const grid = await screen.findByRole("region", { name: "插件清单，可滚动查看" });
    await within(grid).findByText("dsh-a");
    // 取消再勾选会把 dsh-a 挪到 Set 末尾，得到非字典序的选择顺序。
    fireEvent.click(screen.getByLabelText("勾选 dsh-a"));
    fireEvent.click(screen.getByLabelText("勾选 dsh-a"));
    fireEvent.click(screen.getByRole("button", { name: "安装 2 项" }));
    fireEvent.click(await screen.findByRole("button", { name: "开始安装" }));

    await waitFor(() => expect(api.apply).toHaveBeenCalled());
    expect(api.applyToken).toHaveBeenCalledWith("C:/profile", ["dsh-b", "dsh-a"]);
    const submitted = api.apply.mock.calls[0][0];
    expect(submitted.plugins).toEqual(["dsh-b", "dsh-a"]);
    expect(submitted.confirmToken).toBe("apply-token");
  });

  it("安装进行中可以取消，取消后标为已取消而不是失败", async () => {
    let resolveApply!: (value: unknown) => void;
    api.apply.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveApply = resolve;
        }),
    );
    render(<DshPluginsPage />);
    const grid = await screen.findByRole("region", { name: "插件清单，可滚动查看" });
    await within(grid).findByText("dsh-a");
    fireEvent.click(screen.getByRole("button", { name: "安装 2 项" }));
    fireEvent.click(await screen.findByRole("button", { name: "开始安装" }));
    const cancel = await screen.findByRole("button", { name: "取消安装" });
    fireEvent.click(cancel);
    await waitFor(() => expect(api.cancelRun).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "正在取消，等待当前步骤结束" })).toBeDisabled();
    await act(async () => {
      resolveApply({
        ok: false,
        cancelled: true,
        strategy: "pnpm",
        message: "已取消：pnpm 进程树已终止，清单与锁文件已回退",
        steps: [],
        snapshot: null,
      });
    });
    expect(await screen.findByText(/已取消：pnpm 进程树已终止/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "取消安装" })).not.toBeInTheDocument();
  });
});
