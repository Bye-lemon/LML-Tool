import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PluginDetail } from "@/components/dsh-plugins/PluginDetail";
import { SettingsPanel } from "@/components/dsh-plugins/SettingsPanel";
import { SnapshotList } from "@/components/dsh-plugins/SnapshotList";
import { PluginTable } from "@/components/dsh-plugins/PluginTable";
import { PlanPreview } from "@/components/dsh-plugins/PlanPreview";
import { commitTargets, forgetTarget, selectAll, toggleSelection } from "@/components/dsh-plugins/selection";
import type { PluginPlan, PluginRow, PluginUpdateSettings, RollbackCheckpoint } from "@/types/dsh-plugins";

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
    expect(screen.getByText(/还没有快照/)).toBeInTheDocument();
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
