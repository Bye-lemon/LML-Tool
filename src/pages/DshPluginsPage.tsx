import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowUpCircle, ListChecks, Play, RefreshCw, Settings2 } from "@/components/ui/fluent-icons";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PluginDetail } from "@/components/dsh-plugins/PluginDetail";
import { PluginTable } from "@/components/dsh-plugins/PluginTable";
import { PlanPreview } from "@/components/dsh-plugins/PlanPreview";
import { commitTargets, forgetTarget, selectAll, toggleSelection } from "@/components/dsh-plugins/selection";
import { ProfileSwitcher, type ProfileOption } from "@/components/dsh-plugins/ProfileSwitcher";
import { RunTimeline } from "@/components/dsh-plugins/RunTimeline";
import { SettingsPanel } from "@/components/dsh-plugins/SettingsPanel";
import { SnapshotList } from "@/components/dsh-plugins/SnapshotList";
import { formatError } from "@/lib/feedback";
import { isTauriRuntime } from "@/lib/tools";
import {
  applyDshPluginUpdates,
  cancelDshPluginRun,
  getDshPluginApplyToken,
  getDshHome,
  getDshPluginInventory,
  getDshPluginSettings,
  getDshPluginSettingsToken,
  getDshPluginPlan,
  getDshPluginRollbackToken,
  listDshPluginSnapshots,
  rollbackDshPlugins,
  saveDshPluginSettings,
} from "@/lib/dsh-plugins-api";
import type {
  PluginInventory,
  PluginPlan,
  PluginRun,
  PluginRunEvent,
  PluginUpdateSettings,
  RollbackCheckpoint,
} from "@/types/dsh-plugins";

type Filter = "all" | "outdated" | "current";
type WorkspaceTab = "list" | "workspace" | "snapshots";

const DEFAULT_SETTINGS: PluginUpdateSettings = {
  profile: "",
  safeMode: true,
  allowPrerelease: false,
  minReleaseAgeHours: 24,
  stopRuntime: true,
  verifyRuntime: true,
  autoSnapshot: true,
};

// 批量确认里最多逐条列出这么多插件，其余用总数概括。
const APPLY_LIST_LIMIT = 8;

export default function DshPluginsPage() {
  const desktop = isTauriRuntime();
  const [dshHome, setDshHome] = useState("");
  const [settings, setSettings] = useState<PluginUpdateSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<PluginUpdateSettings | null>(null);
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [inventory, setInventory] = useState<PluginInventory | null>(null);
  const [plan, setPlan] = useState<PluginPlan | null>(null);
  const [snapshots, setSnapshots] = useState<RollbackCheckpoint[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // 用户在下拉里显式选定的目标版本；未选的插件取 registry 最新版。
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [active, setActive] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [tab, setTab] = useState<WorkspaceTab>("list");
  const [checking, setChecking] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [events, setEvents] = useState<PluginRunEvent[]>([]);
  const [result, setResult] = useState<PluginRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);
  const [confirmRollback, setConfirmRollback] = useState<RollbackCheckpoint | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshSnapshots = useCallback(async (profile: string) => {
    try {
      const list = await listDshPluginSnapshots(profile);
      if (mounted.current) setSnapshots(list);
    } catch {
      if (mounted.current) setSnapshots([]);
    }
  }, []);

  const check = useCallback(
    async (profile: string, current: PluginUpdateSettings) => {
      setChecking(true);
      setError(null);
      setPhase("checking");
      try {
        // 版本查询来自本地 registry HTTP，先出清单，再补预演；避免"进入页面像卡住"。
        const next = await getDshPluginInventory(profile);
        if (!mounted.current) return;
        setInventory(next);
        setActive(
          (prev) => prev ?? next.rows.find((row) => row.state === "outdated")?.name ?? next.rows[0]?.name ?? null,
        );
        const nextPlan = await getDshPluginPlan({
          profile,
          plugins: [],
          safeMode: current.safeMode,
          allowPrerelease: current.allowPrerelease,
          minReleaseAgeHours: current.minReleaseAgeHours,
          stopRuntime: current.stopRuntime,
        });
        if (!mounted.current) return;
        setPlan(nextPlan);
        setSelected(new Set(nextPlan.changes.map((change) => change.name)));
        await refreshSnapshots(profile);
      } catch (cause) {
        if (mounted.current) setError(formatError(cause));
      } finally {
        if (mounted.current) {
          setChecking(false);
          setPhase("idle");
        }
      }
    },
    [refreshSnapshots],
  );

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void (async () => {
      try {
        const [home, saved] = await Promise.all([getDshHome(), getDshPluginSettings()]);
        if (cancelled) return;
        setDshHome(home);
        setSettings(saved);
        setSavedSettings(saved);
        setProfiles([{ path: saved.profile, label: "当前 profile" }]);
        if (saved.profile) await check(saved.profile, saved);
      } catch (cause) {
        if (!cancelled) setError(formatError(cause));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [desktop, check]);

  const rows = useMemo(() => inventory?.rows ?? [], [inventory]);
  // 首屏清单还在读取：不要把"正在检查"渲染成 0 个插件或空清单。
  const loadingInventory = checking && inventory === null;
  const filtered = useMemo(() => {
    switch (filter) {
      case "outdated":
        return rows.filter((row) => row.state === "outdated");
      case "current":
        return rows.filter((row) => row.state === "current");
      default:
        return rows;
    }
  }, [rows, filter]);
  const outdatedCount = rows.filter((row) => row.state === "outdated").length;
  const emptyText =
    filter === "outdated" ? "没有可更新的插件" : filter === "current" ? "没有已是最新的插件" : "没有可显示的插件";
  // 只保留仍然勾选着的显式版本选择，取消勾选后不残留。
  const pickedTargets = useMemo(() => commitTargets(targets, selected), [targets, selected]);
  // 确认清单：显式目标版本优先，其次预演计划里的目标版本。
  const applyItems = useMemo(() => {
    const planned = new Map((plan?.changes ?? []).map((change) => [change.name, change]));
    const rowsByName = new Map(rows.map((row) => [row.name, row]));
    return Array.from(selected)
      .sort((left, right) => left.localeCompare(right))
      .map((name) => {
        const change = planned.get(name);
        const row = rowsByName.get(name);
        return {
          name,
          current: change?.current ?? row?.installed ?? "",
          target: pickedTargets[name] ?? change?.target ?? row?.latest ?? "",
        };
      });
  }, [plan, pickedTargets, rows, selected]);
  const activePlugin = rows.find((row) => row.name === active) ?? null;
  const dirty = settings && savedSettings ? JSON.stringify(settings) !== JSON.stringify(savedSettings) : false;
  const busy = checking || planning || running;

  async function runPlan() {
    if (!settings) return;
    setPlanning(true);
    setError(null);
    try {
      const next = await getDshPluginPlan({
        profile: settings.profile,
        plugins: Array.from(selected),
        targets: pickedTargets,
        includeNested: true,
        safeMode: settings.safeMode,
        allowPrerelease: settings.allowPrerelease,
        minReleaseAgeHours: settings.minReleaseAgeHours,
        stopRuntime: settings.stopRuntime,
      });
      if (mounted.current) {
        setPlan(next);
        setTab("workspace");
      }
    } catch (cause) {
      if (mounted.current) setError(formatError(cause));
    } finally {
      if (mounted.current) setPlanning(false);
    }
  }

  async function saveSettings() {
    if (!settings) return;
    setSavingSettings(true);
    setError(null);
    try {
      const token = await getDshPluginSettingsToken();
      const saved = await saveDshPluginSettings(settings, token);
      if (!mounted.current) return;
      setSettings(saved);
      setSavedSettings(saved);
      setRulesOpen(false);
      await check(saved.profile, saved);
    } catch (cause) {
      if (mounted.current) setError(formatError(cause));
    } finally {
      if (mounted.current) setSavingSettings(false);
    }
  }

  async function apply() {
    if (!settings) return;
    const plugins = Array.from(selected);
    setConfirmApply(false);
    setRunning(true);
    setCancelling(false);
    setTab("workspace");
    setPhase("plan");
    setEvents([]);
    setResult(null);
    setError(null);
    try {
      const confirmToken = await getDshPluginApplyToken(settings.profile, plugins);
      setPhase("snapshot");
      const run = await applyDshPluginUpdates(
        { profile: settings.profile, plugins, targets: pickedTargets, confirmToken },
        (event) => {
          if (!mounted.current) return;
          setEvents((prev) => [...prev, event]);
          if (event.kind === "phase" && event.phase) setPhase(event.phase);
        },
      );
      if (!mounted.current) return;
      setResult(run);
      setPhase("done");
      await check(settings.profile, settings);
    } catch (cause) {
      if (mounted.current) {
        setPhase("error");
        setError(formatError(cause));
      }
    } finally {
      if (mounted.current) {
        setRunning(false);
        setCancelling(false);
      }
    }
  }

  async function cancelRun() {
    if (!running || cancelling) return;
    setCancelling(true);
    try {
      // 后端只置取消标志；真正的收尾由正在跑的那次 apply 返回。
      const accepted = await cancelDshPluginRun();
      if (!accepted) setCancelling(false);
    } catch (cause) {
      if (mounted.current) setCancelling(false);
      setError(formatError(cause));
    }
  }

  async function rollback(snapshot: RollbackCheckpoint) {
    if (!settings) return;
    setConfirmRollback(null);
    setRunning(true);
    setCancelling(false);
    setTab("workspace");
    setEvents([]);
    setPhase("snapshot");
    setError(null);
    try {
      const token = await getDshPluginRollbackToken(settings.profile, snapshot.id);
      const run = await rollbackDshPlugins(settings.profile, snapshot.id, token, (event) => {
        if (!mounted.current) return;
        setEvents((prev) => [...prev, event]);
      });
      if (!mounted.current) return;
      setResult(run);
      setPhase("done");
      await check(settings.profile, settings);
    } catch (cause) {
      if (mounted.current) {
        setPhase("error");
        setError(formatError(cause));
      }
    } finally {
      if (mounted.current) {
        setRunning(false);
        setCancelling(false);
      }
    }
  }

  return (
    <PageShell wide>
      <ToolPageHead
        title="DSH 插件更新"
        help={`检查 profile 内第三方插件版本，先预演再安装；只写 package.json、锁文件与 .plugin-backup-* 目录，安装前自动建快照。${dshHome ? `（DSH_HOME：${dshHome}）` : ""}`}
        actions={
          <>
            <ProfileSwitcher
              value={settings?.profile ?? ""}
              options={profiles}
              disabled={busy}
              onChange={(path) => {
                if (settings) {
                  const next = { ...settings, profile: path };
                  setSettings(next);
                  void check(path, next);
                }
              }}
            />
            <Button
              type="button"
              variant={dirty ? "default" : "outline"}
              size="sm"
              disabled={busy || !settings}
              onClick={() => setRulesOpen(true)}
              className="gap-1.5"
            >
              <Settings2 className="size-4" aria-hidden="true" />
              更新规则
              {dirty ? (
                <span className="bg-primary-foreground size-1.5 rounded-full" aria-label="有未保存的改动" />
              ) : null}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || !settings}
              onClick={() => settings && void check(settings.profile, settings)}
              className="gap-1.5"
            >
              <RefreshCw className={"size-4 " + (checking ? "animate-spin" : "")} aria-hidden="true" />
              检查更新
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy || !settings || selected.size === 0}
              onClick={() => setConfirmApply(true)}
              className="gap-1.5"
            >
              <ArrowUpCircle className="size-4" aria-hidden="true" />
              安装 {selected.size} 项
            </Button>
          </>
        }
      />

      {!desktop ? (
        <Alert variant="warning" className="mb-3">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>需要桌面应用</AlertTitle>
          <AlertDescription>插件清单命令与安装需要 Windows 桌面应用环境。</AlertDescription>
        </Alert>
      ) : null}

      {error ? (
        <Alert variant="destructive" className="mb-3">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>操作失败</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <Tabs value={tab} onValueChange={(value) => setTab(value as WorkspaceTab)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label="插件工作区">
            <TabsTrigger value="list">插件清单</TabsTrigger>
            <TabsTrigger value="workspace">预演与运行</TabsTrigger>
            <TabsTrigger value="snapshots">回滚点</TabsTrigger>
          </TabsList>
          {tab === "list" ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs tabular-nums">
                {loadingInventory
                  ? "正在检查插件版本…"
                  : `${rows.length} 个插件 · ${outdatedCount} 可更新 · 已选 ${selected.size}`}
              </span>
              <ToggleGroup
                type="single"
                value={filter}
                onValueChange={(value) => value && setFilter(value as Filter)}
                aria-label="筛选插件"
                size="sm"
              >
                <ToggleGroupItem value="all">全部</ToggleGroupItem>
                <ToggleGroupItem value="outdated">可更新</ToggleGroupItem>
                <ToggleGroupItem value="current">已是最新</ToggleGroupItem>
              </ToggleGroup>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !settings}
                onClick={() => void runPlan()}
                className="gap-1.5"
              >
                <ListChecks className="size-3.5" aria-hidden="true" />
                预演选中
              </Button>
            </div>
          ) : null}
        </div>

        <TabsContent value="list">
          <Card>
            <CardContent className="pt-4">
              <PluginTable
                rows={filtered}
                loading={loadingInventory}
                emptyText={emptyText}
                selected={selected}
                active={active}
                onActive={setActive}
                onToggle={(name) => {
                  if (selected.has(name)) setTargets((prev) => forgetTarget(prev, name));
                  setSelected((prev) => toggleSelection(prev, name));
                }}
                targeted={new Set(Object.keys(targets))}
                onDetail={(name) => {
                  setActive(name);
                  setDetailOpen(true);
                }}
                onToggleAll={(checked) => {
                  setSelected(selectAll(rows, checked));
                  if (!checked) setTargets({});
                }}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="workspace">
          <div className="flex flex-col gap-3">
            <PlanPreview plan={plan} busy={planning || checking} />
            <Card>
              <CardContent className="pt-4">
                <RunTimeline
                  running={running}
                  cancelling={cancelling}
                  onCancel={cancelRun}
                  phase={phase}
                  events={events}
                  result={result}
                  canRollback={Boolean(result?.snapshot)}
                  onRollback={() => {
                    const snapshot = snapshots.find((item) => item.id === result?.snapshot);
                    if (snapshot) setConfirmRollback(snapshot);
                  }}
                />
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="snapshots">
          <Card>
            <CardContent className="pt-4">
              <SnapshotList snapshots={snapshots} disabled={busy} onRollback={setConfirmRollback} />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent size="default">
          <DialogHeader>
            <DialogTitle>插件详情</DialogTitle>
            <DialogDescription>安装前会再核对版本与发布时间。</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {activePlugin ? (
              <PluginDetail
                plugin={activePlugin}
                processes={plan?.processes ?? []}
                target={targets[activePlugin.name]}
                onTarget={(version) => {
                  setTargets((prev) => {
                    const next = { ...prev };
                    if (version) next[activePlugin.name] = version;
                    else delete next[activePlugin.name];
                    return next;
                  });
                  // 指定了版本就是把这一项纳入本次安装，避免选了却不生效。
                  if (version) {
                    setSelected((prev) => new Set(prev).add(activePlugin.name));
                  }
                }}
                minReleaseAgeHours={settings?.minReleaseAgeHours ?? DEFAULT_SETTINGS.minReleaseAgeHours}
                profile={settings?.profile ?? ""}
              />
            ) : (
              <p className="text-muted-foreground text-sm">未选择插件。</p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setDetailOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        <DialogContent size="default">
          <DialogHeader>
            <DialogTitle>更新规则</DialogTitle>
            <DialogDescription>规则会影响"检查更新"和预演时的候选版本。</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <SettingsPanel
              value={settings ?? DEFAULT_SETTINGS}
              onChange={setSettings}
              disabled={busy || !settings}
              bare
            />
          </DialogBody>
          <DialogFooter className="justify-between gap-2">
            <span className="text-muted-foreground text-xs">{dirty ? "有未保存的改动" : "已保存"}</span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setRulesOpen(false)}>
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!dirty || savingSettings || running}
                onClick={() => void saveSettings()}
              >
                保存规则
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmApply} onOpenChange={setConfirmApply}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>安装 {selected.size} 个插件更新？</AlertDialogTitle>
            <AlertDialogDescription>
              安装前会创建回滚快照
              {settings?.stopRuntime ? "，先停止占用进程" : ""}
              {settings?.verifyRuntime ? "，安装后拉起并校验" : ""}。失败的插件会单独回退，已成功的不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody>
            <ul className="space-y-1" aria-label="将安装的插件">
              {applyItems.slice(0, APPLY_LIST_LIMIT).map((item) => (
                <li
                  key={item.name}
                  className="bg-control/40 flex items-center justify-between gap-3 rounded-md border px-2 py-1.5"
                >
                  <span className="min-w-0 truncate text-xs font-medium">{item.name}</span>
                  <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">
                    {item.current ? item.current + " → " : "→ "}
                    {item.target}
                  </span>
                </li>
              ))}
            </ul>
            {applyItems.length > APPLY_LIST_LIMIT ? (
              <p className="text-muted-foreground mt-2 text-xs">
                仅列出前 {APPLY_LIST_LIMIT} 项，共 {applyItems.length} 项将安装。
              </p>
            ) : null}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void apply()}>
              <Play className="size-4" aria-hidden="true" />
              开始安装
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmRollback !== null} onOpenChange={(open) => !open && setConfirmRollback(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>回滚到 {confirmRollback?.id}？</AlertDialogTitle>
            <AlertDialogDescription>
              会恢复该快照里的 package.json 与锁文件，然后重新安装。当前版本会被替换。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => confirmRollback && void rollback(confirmRollback)}
            >
              确认回滚
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
