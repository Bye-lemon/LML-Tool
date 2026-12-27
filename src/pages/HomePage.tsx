import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BriefcaseBusiness,
  House,
  RefreshCw,
  Settings2,
  Network,
  Shield,
  Terminal,
} from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { StaggerList } from "@/components/layout/motion";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { GhProxyQuickCard } from "@/components/home/GhProxyQuickCard";
import { WindowsColorModeSwitch } from "@/components/home/WindowsColorModeSwitch";
import { useModals } from "@/components/layout/ConfirmProvider";
import { sceneApi, type EnvironmentScene, type ScenePreview, type SceneResult } from "@/lib/environment-scenes";
import { getCurrentProxyState, getEnvStates, getNetworkInterfaceDetails, getPublicIpInfo } from "@/lib/tauri-commands";
import { WORKBENCH_MODES, modeSummary, proxyDisplay } from "@/lib/workbench-home";
import { getRecentActions, recordRecentAction } from "@/lib/toolbox-storage";
import { STATE_COPY } from "@/lib/state-copy";
import { setDesktopTask } from "@/lib/desktop-tasks";
import { formatError } from "@/lib/feedback";
import { toast } from "@/lib/toast";

const ScenarioEditor = lazy(() => import("@/components/scenarios/ScenarioEditor"));

function PublicIpStatus() {
  const lookup = useQuery({
    queryKey: ["workbench-home", "public-ip"],
    queryFn: getPublicIpInfo,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const location = [...new Set([lookup.data?.country, lookup.data?.region, lookup.data?.city].filter(Boolean))].join(
    " · ",
  );
  return (
    <div className="max-w-64 min-w-0 text-right text-xs" aria-label="公网 IP 与归属地" aria-busy={lookup.isFetching}>
      {lookup.data ? (
        <>
          <p className="break-all">
            <span className="text-muted-foreground">公网 IP </span>
            <span className="font-mono tabular-nums">{lookup.data.ip}</span>
          </p>
          <p className="text-muted-foreground break-words">{location || "归属地未知"}</p>
          {lookup.isError && (
            <p className="text-destructive" role="status">
              更新失败 · 显示上次结果
            </p>
          )}
        </>
      ) : (
        <p className="text-muted-foreground" role="status">
          {lookup.isPending ? "正在查询公网 IP…" : "公网 IP 查询失败"}
        </p>
      )}
    </div>
  );
}

function DailyClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="text-right">
      <time className="font-mono text-lg tabular-nums" dateTime={now.toISOString()}>
        {now.toLocaleTimeString("zh-CN", { hour12: false })}
      </time>
      <p className="text-muted-foreground text-xs">
        {now.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}
      </p>
    </div>
  );
}
const runLabels = {
  running: "正在切换",
  succeeded: "最近成功切换",
  failed: "切换未完成",
  interrupted: "上次结果未确认",
};
export default function HomePage() {
  const client = useQueryClient();
  const { showConfirm } = useModals();
  const scenes = useQuery({ queryKey: ["environment-scenes"], queryFn: sceneApi.list, retry: false });
  const lastRun = useQuery({
    queryKey: ["environment-scenes", "run"],
    queryFn: sceneApi.run,
    retry: false,
    refetchInterval: (query) => (query.state.data?.state === "running" ? 1000 : 10_000),
  });
  const observedRunFinish = useRef<number | null>(null);
  const latestRunFinish = lastRun.data?.finished_at_ms ?? null;
  useEffect(() => {
    if (latestRunFinish === null) return;
    if (observedRunFinish.current === null) {
      observedRunFinish.current = latestRunFinish;
      return;
    }
    if (observedRunFinish.current === latestRunFinish) return;
    observedRunFinish.current = latestRunFinish;
    for (const queryKey of [["workbench-home"], ["environment-scenes"], ["env"], ["net"], ["development-workbench"]]) {
      void client.invalidateQueries({ queryKey });
    }
  }, [client, latestRunFinish]);
  const network = useQuery({
    queryKey: ["workbench-home", "network"],
    queryFn: getNetworkInterfaceDetails,
    staleTime: 30_000,
    retry: false,
  });
  const proxy = useQuery({
    queryKey: ["workbench-home", "proxy"],
    queryFn: getCurrentProxyState,
    staleTime: 30_000,
    retry: false,
  });
  const env = useQuery({
    queryKey: ["workbench-home", "env"],
    queryFn: () => getEnvStates<{ manager: string; matched_profile_id: string | null }[]>(),
    staleTime: 30_000,
    retry: false,
  });
  const [editingBusy, setEditingBusy] = useState(false);
  const [editing, setEditing] = useState<(typeof WORKBENCH_MODES)[number] | null>(null);
  const [editingDirty, setEditingDirty] = useState(false);
  const discardPrompt = useRef(false);
  const [confirmation, setConfirmation] = useState<{ scene: EnvironmentScene; preview: ScenePreview } | null>(null);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ name: string; value: SceneResult } | null>(null);
  const guard = useRef(false);
  const openEditor = useCallback((mode: (typeof WORKBENCH_MODES)[number]) => {
    setEditingDirty(false);
    setEditing(mode);
  }, []);
  const closeEditor = useCallback(() => {
    if (discardPrompt.current) return;
    if (!editingDirty) {
      setEditing(null);
      return;
    }
    discardPrompt.current = true;
    void showConfirm("放弃未保存的配置？", "当前模式的改动尚未保存，关闭后会丢失。", {
      danger: true,
      confirmText: "放弃修改",
      cancelText: "继续编辑",
    }).then((discard) => {
      discardPrompt.current = false;
      if (!discard) return;
      setEditingDirty(false);
      setEditing(null);
    });
  }, [editingDirty, showConfirm]);
  const running = !!busy || lastRun.data?.state === "running";
  const adapters = (network.data ?? []).filter((item) => item.ipv4.some((ip) => !ip.startsWith("127.")));
  const recent = getRecentActions(4);
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["workbench-home"] }),
      client.invalidateQueries({ queryKey: ["environment-scenes"] }),
      client.invalidateQueries({ queryKey: ["env"] }),
      client.invalidateQueries({ queryKey: ["net"] }),
      client.invalidateQueries({ queryKey: ["development-workbench"] }),
    ]);
  async function perform(scene: EnvironmentScene, operation: () => Promise<void>) {
    if (guard.current || lastRun.data?.state === "running") return;
    guard.current = true;
    setBusy(scene.id);
    setError("");
    setResult(null);
    setDesktopTask("workbench-mode", { state: "running" });
    try {
      await operation();
    } catch (e) {
      setError(`${scene.name}：${formatError(e)}`);
      setConfirmation(null);
    } finally {
      guard.current = false;
      setBusy(null);
      setDesktopTask("workbench-mode", null);
      void refresh();
    }
  }
  const apply = useCallback(
    async (scene: EnvironmentScene, preview: ScenePreview, rememberChoice: boolean) => {
      const pending = sceneApi.apply(preview.token, rememberChoice);
      void client.invalidateQueries({ queryKey: ["environment-scenes", "run"] });
      const value = await pending;
      setConfirmation(null);
      recordRecentAction({
        id: `mode:${scene.id}:${Date.now()}`,
        label: `${scene.name} · ${value.success ? "切换完成" : "未完整切换"}`,
      });
      // 无告警的成功只留 toast；就地横幅只承载失败与「成功但有告警」。
      if (value.success && !value.warning) {
        toast.success(`${scene.name} · 切换完成`);
        setResult(null);
        return;
      }
      setResult({ name: scene.name, value });
    },
    [client],
  );
  function switchMode(scene: EnvironmentScene) {
    void perform(scene, async () => {
      const preview = await sceneApi.preview(scene);
      if (preview.one_click_ready) await apply(scene, preview, false);
      else {
        setRemember(true);
        setConfirmation({ scene, preview });
      }
    });
  }
  const failedRun = lastRun.data && ["failed", "interrupted"].includes(lastRun.data.state) ? lastRun.data : null;
  return (
    <PageShell className="space-y-4">
      <ToolPageHead
        title="工作台"
        actions={
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
            <PublicIpStatus />
            <DailyClock />
            <WindowsColorModeSwitch />
            <Button
              variant="outline"
              size="icon"
              aria-label="刷新工作台"
              disabled={running || network.isFetching || proxy.isFetching || env.isFetching}
              onClick={() => void refresh()}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        }
      />
      {(error || scenes.isError || lastRun.isError) && (
        <Alert variant="destructive">
          <AlertDescription>{error || formatError(scenes.error || lastRun.error)}</AlertDescription>
        </Alert>
      )}
      {result && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>
              {result.name} · {result.value.success ? "切换完成，有告警" : "未完整切换"}
            </p>
            {result.value.warning && <p>{result.value.warning}</p>}
            {!result.value.success &&
              result.value.steps
                .filter((step) => ["failed", "restore_failed"].includes(step.status))
                .map((step, index) => (
                  <p key={index}>
                    {step.label}：{step.message}
                  </p>
                ))}
            <RawOutputDialog
              title="模式切换结果"
              label="步骤结果"
              output={result.value.steps.map((step) => `${step.label}：${step.message}`).join("\n")}
            />
          </AlertDescription>
        </Alert>
      )}
      {!result && failedRun && (
        <Alert variant="destructive">
          <AlertDescription>
            {failedRun.name} · {runLabels[failedRun.state]}
            {failedRun.warning && <p>{failedRun.warning}</p>}
            {failedRun.steps
              .filter((step) => ["failed", "restore_failed"].includes(step.status))
              .map((step, index) => (
                <p key={index}>
                  {step.label}：{step.message}
                </p>
              ))}
          </AlertDescription>
        </Alert>
      )}
      <div className="responsive-panels">
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">环境摘要</h2>
              {running && <span className="text-muted-foreground text-xs">正在切换模式</span>}
            </div>
            <div className="grid gap-2.5 text-sm">
              <div className="flex items-start gap-3">
                <Network className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-muted-foreground text-xs">网卡 / IPv4</p>
                  {network.isPending ? (
                    <Spinner size="sm" />
                  ) : network.isError ? (
                    <p className="text-destructive">网卡检测失败：{formatError(network.error)}</p>
                  ) : adapters.length ? (
                    adapters.slice(0, 2).map((item) => (
                      <p key={item.name} className="break-all">
                        {item.name} · <span className="font-mono">{item.ipv4.join(" / ")}</span>
                      </p>
                    ))
                  ) : (
                    <p>未检测到可用 IPv4 地址</p>
                  )}
                  {adapters.length > 2 && (
                    <Link className="text-primary text-xs underline" to="/net/interface">
                      另有 {adapters.length - 2} 个网卡
                    </Link>
                  )}
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Shield className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-muted-foreground text-xs">Windows 系统代理</p>
                  {proxy.isPending ? (
                    <Spinner size="sm" />
                  ) : proxy.isError ? (
                    <p className="text-destructive">代理检测失败：{formatError(proxy.error)}</p>
                  ) : proxy.data ? (
                    <p className="break-all">
                      {proxy.data.enabled ? `手动代理开启 · ${proxyDisplay(proxy.data.server)}` : "手动代理关闭"}
                      {" · "}
                      {proxy.data.use_setup_script ? "设置脚本开启" : "设置脚本关闭"}
                      {proxy.data.auto_detect && " · 自动检测开启"}
                    </p>
                  ) : (
                    <p>代理状态未确认</p>
                  )}
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Terminal className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-muted-foreground text-xs">环境变量 Profile</p>
                  {env.isPending ? (
                    <Spinner size="sm" />
                  ) : env.isError ? (
                    <p className="text-destructive">环境检测失败：{formatError(env.error)}</p>
                  ) : (
                    <p>
                      {env.data?.filter((item) => item.matched_profile_id).length ?? 0} / {env.data?.length ?? 0}{" "}
                      个项目匹配已保存配置
                    </p>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-semibold">最近操作</h2>
            {!recent.length && !lastRun.data ? (
              <EmptyState
                className="border-0 bg-transparent px-0 py-2"
                illustration={<DrawerArt className="w-[160px]" />}
                title={STATE_COPY.empty.title}
                description="切换环境或安装完成后，最近一次操作会记在这里。"
                quote={STATE_COPY.empty.quote}
                quoteBy={STATE_COPY.empty.quoteBy}
              />
            ) : (
              <ul className="space-y-2 text-sm">
                {lastRun.data && (
                  <li className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">
                      {lastRun.data.name} ·{" "}
                      {lastRun.data.state === "succeeded" ? "切换完成" : runLabels[lastRun.data.state]}
                    </span>
                    <time className="text-muted-foreground shrink-0 font-mono text-xs">
                      {new Date(lastRun.data.finished_at_ms ?? lastRun.data.started_at_ms).toLocaleTimeString("zh-CN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      })}
                    </time>
                  </li>
                )}
                {recent
                  .filter((item) => !item.id.startsWith("mode:"))
                  .slice(0, 4)
                  .map((item) => (
                    <li key={item.id} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate" title={item.label}>
                        {item.label}
                      </span>
                      <time className="text-muted-foreground shrink-0 font-mono text-xs">
                        {new Date(item.at).toLocaleTimeString("zh-CN", {
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: false,
                        })}
                      </time>
                    </li>
                  ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <StaggerList className="responsive-panels">
        {WORKBENCH_MODES.map((mode) => {
          const scene = scenes.data?.scenes.find((item) => item.id === mode.id);
          const Icon = mode.kind === "work" ? BriefcaseBusiness : House;
          const last = lastRun.data?.scene_id === mode.id && lastRun.data.state === "succeeded";
          const sceneUnavailable = !scenes.data && (scenes.isPending || scenes.isError);
          return (
            <Card key={mode.id}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-base font-semibold">
                    <Icon className="h-4 w-4" />
                    {mode.name}
                  </h2>
                  {busy === mode.id ? (
                    <Badge variant="warning">切换中</Badge>
                  ) : last ? (
                    <Badge variant="success">最近切换</Badge>
                  ) : !scene ? (
                    scenes.isPending ? (
                      <Badge variant="secondary">读取中</Badge>
                    ) : scenes.isError && !scenes.data ? (
                      <Badge variant="outline">读取失败</Badge>
                    ) : (
                      <Badge variant="outline">待配置</Badge>
                    )
                  ) : null}
                </div>
                {scene ? (
                  <dl className="grid grid-cols-2 gap-x-5 gap-y-2 text-sm">
                    {modeSummary(scene).map((item) => (
                      <div key={item.label} className="flex min-w-0 justify-between gap-2">
                        <dt className="text-muted-foreground shrink-0">{item.label}</dt>
                        <dd className="truncate" title={item.value}>
                          {item.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : scenes.isPending ? (
                  <div className="text-muted-foreground flex min-h-14 items-center gap-2 text-sm">
                    <Spinner size="sm" />
                    正在读取已保存的配置…
                  </div>
                ) : scenes.isError && !scenes.data ? (
                  <div className="text-muted-foreground min-h-14 text-sm">配置状态未确认，请刷新工作台重试。</div>
                ) : (
                  <div className="text-muted-foreground min-h-14 text-sm">选择要切换的配置；未选择的项目保持原样。</div>
                )}
                <div className="flex items-center justify-end gap-3">
                  <Button
                    disabled={running || sceneUnavailable}
                    onClick={() => (scene ? switchMode(scene) : openEditor(mode))}
                  >
                    {busy === mode.id || scenes.isPending ? <Spinner size="sm" /> : <ArrowRight className="h-4 w-4" />}
                    {scenes.isPending
                      ? "读取配置中…"
                      : scenes.isError && !scenes.data
                        ? "暂不可用"
                        : scene
                          ? `切换到${mode.name}`
                          : `配置${mode.name}`}
                  </Button>
                  {scene && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`编辑${mode.name}`}
                      disabled={running}
                      onClick={() => openEditor(mode)}
                    >
                      <Settings2 className="h-4 w-4" />
                      配置
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </StaggerList>
      <GhProxyQuickCard />
      <Dialog
        open={!!editing}
        busy={editingBusy}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
      >
        <DialogContent size="large" onPointerDownOutside={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>配置{editing?.name}</DialogTitle>
            <DialogDescription>保存配置不会立即切换。首次切换核对影响后，可启用一键切换。</DialogDescription>
          </DialogHeader>
          {editing && (
            <Suspense
              fallback={
                <div className="flex min-h-48 items-center justify-center">
                  <Spinner label="加载配置面板…" />
                </div>
              }
            >
              <ScenarioEditor
                key={editing.id}
                variant="dialog"
                mode={editing}
                onBusyChange={setEditingBusy}
                onDirtyChange={setEditingDirty}
                onSaved={() => {
                  setEditingDirty(false);
                  setEditing((current) => (current?.id === editing.id ? null : current));
                }}
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!confirmation}
        busy={!!busy}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      >
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>确认切换 · {confirmation?.scene.name}</DialogTitle>
            <DialogDescription>
              将应用以下配置，失败时尝试恢复已执行步骤。
              {confirmation?.scene.network && "IP / DNS 最后执行，可能中断连接并请求 Windows 管理员授权。"}
              {!!(
                confirmation?.scene.environment.length ||
                confirmation?.scene.mirrors?.some((item) => item.scope !== "file")
              ) && "已打开的终端可能保留旧环境变量。"}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-3">
              {confirmation?.preview.items.map((item, index) => (
                <div key={index} className="space-y-1 rounded-md border p-3 text-sm">
                  <p className="font-medium">{item.label}</p>
                  <p className="text-muted-foreground break-all">当前：{item.before}</p>
                  <p className="break-all">目标：{item.after}</p>
                </div>
              ))}
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="remember-mode"
                checked={remember}
                disabled={!!busy}
                onCheckedChange={(value) => setRemember(value === true)}
              />
              <Label htmlFor="remember-mode" className="text-sm leading-5">
                以后直接切换此模式；目标配置变化后重新确认
              </Label>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={!!busy} onClick={() => setConfirmation(null)}>
              取消
            </Button>
            <Button
              disabled={!!busy}
              onClick={() => {
                if (confirmation)
                  void perform(confirmation.scene, () => apply(confirmation.scene, confirmation.preview, remember));
              }}
            >
              {busy && <Spinner size="sm" />}确认切换
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
