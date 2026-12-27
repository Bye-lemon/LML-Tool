import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageShell } from "@/components/layout/PageShell";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import ScenarioSwitchDialog from "@/components/scenarios/ScenarioSwitchDialog";
import WifiTriggerStatusCard from "@/components/scenarios/WifiTriggerStatusCard";
import {
  SCENARIO_RECORD_LABELS,
  appendScenarioHistory,
  buildScenarioDetails,
  buildScenarioRecords,
  formatScenarioTime,
  readScenarioHistory,
  runRecord,
  scenarioCardRows,
  scenarioChips,
  type ScenarioConfigs,
  type ScenarioDetailRow,
  type ScenarioEnvManager,
  type ScenarioRecord,
  type ScenarioRecordState,
} from "@/components/scenarios/scenario-format";
import {
  sceneApi,
  wifiTriggerApi,
  type EnvironmentScene,
  type ScenePreview,
  type SceneResult,
} from "@/lib/environment-scenes";
import { formatError } from "@/lib/feedback";
import { STATE_COPY } from "@/lib/state-copy";
import { disposeHomePageAgent } from "@/app/page-agent";
import { queryKeys } from "@/lib/query-client";
import {
  getImageGenServices,
  getLlmRegistry,
  loadEnvConfig,
  loadNetworkConfig,
  loadProxyConfig,
} from "@/lib/tauri-commands";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const recordVariant: Record<ScenarioRecordState, "success" | "destructive" | "warning" | "secondary"> = {
  succeeded: "success",
  failed: "destructive",
  warning: "warning",
  interrupted: "warning",
  running: "secondary",
};

function recordSwitchResult(scene: EnvironmentScene, from: string | null, state: "succeeded" | "failed" | "warning") {
  const at = Date.now();
  return appendScenarioHistory({
    id: `${at}-${scene.id}`,
    at,
    from,
    to: scene.name,
    sceneId: scene.id,
    state,
  });
}

export default function ScenarioHomePage() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const scenesQuery = useQuery({ queryKey: ["environment-scenes"], queryFn: sceneApi.list, retry: false });
  const runQuery = useQuery({
    queryKey: ["environment-scenes", "run"],
    queryFn: sceneApi.run,
    retry: false,
    refetchInterval: (query) => (query.state.data?.state === "running" ? 1000 : 3000),
  });
  const envQuery = useQuery({
    queryKey: ["environment-scenes", "config", "env"],
    queryFn: () => loadEnvConfig<{ managers: ScenarioEnvManager[] }>(),
    retry: false,
  });
  const proxyQuery = useQuery({
    queryKey: ["environment-scenes", "config", "proxy"],
    queryFn: loadProxyConfig,
    retry: false,
  });
  const networkQuery = useQuery({
    queryKey: ["environment-scenes", "config", "network"],
    queryFn: loadNetworkConfig,
    retry: false,
  });
  const llmQuery = useQuery({
    queryKey: ["environment-scenes", "config", "llm"],
    queryFn: getLlmRegistry,
    retry: false,
  });
  const imageGenQuery = useQuery({
    queryKey: ["environment-scenes", "config", "image-gen"],
    queryFn: getImageGenServices,
    retry: false,
  });
  const [history, setHistory] = useState(readScenarioHistory);
  const [confirmation, setConfirmation] = useState<{ scene: EnvironmentScene; preview: ScenePreview } | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ name: string; value: SceneResult } | null>(null);
  const lock = useRef(false);
  const scenes = scenesQuery.data?.scenes ?? [];
  const hasTriggers = scenes.some((scene) => (scene.triggers?.length ?? 0) > 0);
  const enabledTriggerCount = scenes.reduce(
    (count, scene) => count + (scene.triggers ?? []).filter((trigger) => trigger.enabled).length,
    0,
  );
  const triggerQuery = useQuery({
    queryKey: ["environment-scenes", "wifi-trigger"],
    queryFn: wifiTriggerApi.status,
    enabled: hasTriggers,
    retry: false,
    refetchInterval: hasTriggers ? 2000 : false,
  });
  const lastRun = runQuery.data ?? null;
  const configs: ScenarioConfigs = {
    managers: envQuery.data?.managers,
    proxy: proxyQuery.data,
    network: networkQuery.data,
    llm: llmQuery.data,
    imageGen: imageGenQuery.data,
  };
  const current =
    lastRun?.state === "succeeded" ? (scenes.find((scene) => scene.id === lastRun.scene_id) ?? null) : null;
  const records = buildScenarioRecords(lastRun, history);
  const lastRecord = runRecord(lastRun, history);
  const running = busy || lastRun?.state === "running";
  const configError = envQuery.error || proxyQuery.error || networkQuery.error;

  const refreshAfterSwitch = () => {
    disposeHomePageAgent();
    for (const queryKey of [
      ["environment-scenes", "run"],
      ["env"],
      ["net"],
      ["development-workbench"],
      queryKeys.settings.llm,
      queryKeys.settings.llmRegistry,
      queryKeys.settings.imageGenServices,
      ["voice-provider"],
    ]) {
      void client.invalidateQueries({ queryKey });
    }
  };

  const applyPreview = async (scene: EnvironmentScene, preview: ScenePreview, remember: boolean) => {
    const from = current?.name ?? null;
    const value = await sceneApi.apply(preview.token, remember);
    setConfirmation(null);
    const state = value.success ? (value.warning ? "warning" : "succeeded") : "failed";
    setHistory(recordSwitchResult(scene, from, state));
    if (value.success && !value.warning) {
      toast.success(`${scene.name} · 切换完成`);
      setResult(null);
    } else {
      setResult({ name: scene.name, value });
    }
  };

  const runSwitch = async (scene: EnvironmentScene, operation: () => Promise<void>) => {
    if (lock.current || lastRun?.state === "running") return;
    lock.current = true;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      await operation();
    } catch (reason) {
      setError(`${scene.name}：${formatError(reason)}`);
      setConfirmation(null);
    } finally {
      lock.current = false;
      setBusy(false);
      refreshAfterSwitch();
    }
  };

  const switchScene = (scene: EnvironmentScene) => {
    void runSwitch(scene, async () => {
      const preview = await sceneApi.preview(scene);
      if (preview.one_click_ready) await applyPreview(scene, preview, false);
      else setConfirmation({ scene, preview });
    });
  };

  const confirmApply = (remember: boolean) => {
    if (!confirmation) return;
    const { scene, preview } = confirmation;
    void runSwitch(scene, async () => {
      await applyPreview(scene, preview, remember);
    });
  };

  return (
    <PageShell>
      <div className="@container/scenarios space-y-4">
        <ToolPageHead title="情景模式" lead="五类配置打包成一组，切换时一起生效。" />
        {(error || scenesQuery.error || runQuery.error || (hasTriggers && triggerQuery.error)) && (
          <Alert variant="destructive">
            <AlertDescription>
              {error || formatError(scenesQuery.error || runQuery.error || (hasTriggers ? triggerQuery.error : null))}
            </AlertDescription>
          </Alert>
        )}
        {result && (
          <Alert variant="destructive">
            <AlertDescription className="space-y-1">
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
            </AlertDescription>
          </Alert>
        )}
        {configError && (
          <Alert variant="warning">
            <AlertDescription>部分配置读取失败：{formatError(configError)}</AlertDescription>
          </Alert>
        )}
        {scenesQuery.isPending ? (
          <div role="status" className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
            <Spinner size="sm" />
            正在读取情景…
          </div>
        ) : scenesQuery.isError && !scenesQuery.data ? (
          <QueryErrorState title="读取情景失败" error={scenesQuery.error} onRetry={() => void scenesQuery.refetch()} />
        ) : scenes.length === 0 ? (
          <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-8">
            <EmptyState
              className="w-full border-0 bg-transparent px-4 py-2"
              title={STATE_COPY.unconfigured.title}
              description={STATE_COPY.unconfigured.description}
              quote={STATE_COPY.unconfigured.quote}
              quoteBy={STATE_COPY.unconfigured.quoteBy}
            />
            <Button
              type="button"
              variant="outline"
              className="text-muted-foreground hover:bg-muted/40 h-56 w-full flex-col gap-2 rounded-lg border-dashed bg-transparent text-base font-semibold"
              onClick={() => navigate("/scenarios/new")}
            >
              <Plus className="size-5" />
              新建情景
            </Button>
          </div>
        ) : (
          <>
            {current ? (
              <CurrentScenarioCard scene={current} configs={configs} record={lastRecord} />
            ) : (
              <Card className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-muted-foreground text-xs">当前情景</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <h2 className="text-xl leading-7 font-semibold">未生效</h2>
                    {lastRun?.state === "running" && <Badge variant="warning">切换中</Badge>}
                  </div>
                  <p className="text-muted-foreground mt-0.5 text-xs">完成一次切换后显示在这里。</p>
                </div>
              </Card>
            )}
            {hasTriggers && triggerQuery.data && (
              <WifiTriggerStatusCard status={triggerQuery.data} enabledCount={enabledTriggerCount} />
            )}
            <section aria-label="情景列表" className="space-y-2">
              <h2 className="text-muted-foreground px-0.5 text-xs">情景 {scenes.length}</h2>
              <div className="grid gap-3 @min-[40rem]/scenarios:grid-cols-2 @min-[64rem]/scenarios:grid-cols-4">
                {scenes.map((scene) => (
                  <ScenarioCard
                    key={scene.id}
                    scene={scene}
                    configs={configs}
                    isCurrent={current?.id === scene.id}
                    running={running}
                    onEdit={() => navigate(`/scenarios/${scene.id}/edit`)}
                    onSwitch={() => switchScene(scene)}
                  />
                ))}
                <Button
                  type="button"
                  variant="outline"
                  aria-label="新建情景"
                  className="text-muted-foreground hover:bg-muted/40 h-auto min-h-44 flex-col gap-2 self-stretch rounded-lg border-dashed bg-transparent font-medium"
                  onClick={() => navigate("/scenarios/new")}
                >
                  <Plus className="size-5" />
                  新建情景
                </Button>
              </div>
            </section>
            {current && <ScenarioDetails scene={current} configs={configs} />}
            <Card as="section" aria-labelledby="scenario-records-heading" className="overflow-hidden">
              <header className="flex items-center gap-2 border-b px-3 py-2">
                <h2 id="scenario-records-heading" className="text-muted-foreground text-xs">
                  切换记录
                </h2>
                <div className="grow" />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={records.length === 0}
                  onClick={() => setRecordsOpen(true)}
                >
                  全部记录
                </Button>
              </header>
              {records.length === 0 ? (
                <EmptyState
                  className="mx-3 my-3 px-3 py-5"
                  title={STATE_COPY.empty.title}
                  description={STATE_COPY.empty.description}
                />
              ) : (
                <RecordList records={records.slice(0, 3)} />
              )}
            </Card>
          </>
        )}
        {confirmation && (
          <ScenarioSwitchDialog
            sceneName={confirmation.scene.name}
            currentName={current?.name ?? null}
            preview={confirmation.preview}
            busy={busy}
            onCancel={() => setConfirmation(null)}
            onApply={confirmApply}
          />
        )}
        <Dialog
          open={recordsOpen}
          onOpenChange={(open) => {
            if (!open) setRecordsOpen(false);
          }}
        >
          <DialogContent size="default">
            <DialogHeader>
              <DialogTitle>切换记录</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <RecordList records={records} />
            </DialogBody>
          </DialogContent>
        </Dialog>
      </div>
    </PageShell>
  );
}

function CurrentScenarioCard({
  scene,
  configs,
  record,
}: {
  scene: EnvironmentScene;
  configs: ScenarioConfigs;
  record: ScenarioRecord | null;
}) {
  const switchNote = record
    ? `${formatScenarioTime(record.at)}${record.from ? ` 由 ${record.from} 切换` : " 切换"} · 新开终端后生效`
    : "新开终端后生效";
  return (
    <Card className="flex flex-col gap-3 p-4 @min-[64rem]/scenarios:flex-row @min-[64rem]/scenarios:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-xs">当前情景</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          <h2 className="text-xl leading-7 font-semibold">{scene.name}</h2>
          <Badge variant="success">已生效</Badge>
        </div>
        <p className="text-muted-foreground mt-0.5 text-xs">{switchNote}</p>
      </div>
      <div className="flex flex-wrap gap-1.5 @min-[64rem]/scenarios:max-w-[46%] @min-[64rem]/scenarios:justify-end">
        {scenarioChips(scene, configs).map((chip) => (
          <span key={chip} className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-[11px]">
            {chip}
          </span>
        ))}
      </div>
      <Button asChild variant="outline" size="sm" className="self-start @min-[64rem]/scenarios:self-auto">
        <Link to={`/scenarios/${scene.id}/edit`}>编辑</Link>
      </Button>
    </Card>
  );
}

function ScenarioCard({
  scene,
  configs,
  isCurrent,
  running,
  onEdit,
  onSwitch,
}: {
  scene: EnvironmentScene;
  configs: ScenarioConfigs;
  isCurrent: boolean;
  running: boolean;
  onEdit: () => void;
  onSwitch: () => void;
}) {
  return (
    <Card
      as="article"
      className={cn("flex min-h-44 flex-col gap-2 p-3.5", isCurrent && "border-primary ring-primary/25 ring-1")}
    >
      <header className="flex min-h-7 items-center gap-2">
        <h3 className="min-w-0 truncate text-[15px] leading-5 font-semibold">{scene.name}</h3>
        {isCurrent && <Badge variant="success">当前</Badge>}
        <div className="grow" />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={`编辑 ${scene.name}`}
          onClick={onEdit}
        >
          <Pencil className="size-3.5" />
        </Button>
      </header>
      <dl className="flex flex-col gap-1.5">
        {scenarioCardRows(scene, configs).map((row) => (
          <div key={row.key} className="flex items-center gap-2 text-sm">
            <dt className="text-muted-foreground w-16 shrink-0 text-xs">{row.key}</dt>
            <dd
              className={cn(
                "min-w-0 flex-1 truncate",
                (row.value === "不改动" || row.value === "—") && "text-muted-foreground",
                row.key === "代理" && "font-mono text-xs",
              )}
              title={row.value}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      {!isCurrent && (
        <div className="mt-auto pt-2">
          <Button type="button" size="sm" aria-label={`切换到${scene.name}`} disabled={running} onClick={onSwitch}>
            切换
          </Button>
        </div>
      )}
    </Card>
  );
}

function ScenarioDetails({ scene, configs }: { scene: EnvironmentScene; configs: ScenarioConfigs }) {
  const details = buildScenarioDetails(scene, configs);
  const cards = [
    { key: "env", title: "环境变量", ...details.env },
    { key: "mirrors", title: "镜像源", ...details.mirrors },
    { key: "proxy", title: "代理", ...details.proxy },
    { key: "network", title: "IP · DNS", ...details.network },
    { key: "models", title: "大模型", ...details.models },
  ];
  return (
    <section aria-labelledby="scenario-details-heading" className="space-y-2">
      <div className="flex items-center gap-2 px-0.5">
        <h2 id="scenario-details-heading" className="text-muted-foreground text-xs">
          {scene.name} · 明细
        </h2>
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">{details.total} 项</span>
      </div>
      <div className="grid gap-3 @min-[40rem]/scenarios:grid-cols-2 @min-[68rem]/scenarios:grid-cols-5">
        {cards.map((card) => (
          <DetailCard key={card.key} title={card.title} count={card.count} rows={card.rows} />
        ))}
      </div>
    </section>
  );
}

function DetailCard({ title, count, rows }: { title: string; count: number; rows: ScenarioDetailRow[] }) {
  return (
    <Card as="article" className="flex flex-col gap-2 p-3.5">
      <header className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">{count}</span>
      </header>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">不改动</p>
      ) : (
        <dl className="flex flex-col gap-1.5">
          {rows.map((row) => (
            <div key={row.key} className="flex items-center gap-2 text-sm">
              <dt className="text-muted-foreground w-20 shrink-0 truncate text-xs" title={row.key}>
                {row.key}
              </dt>
              <dd
                className={cn(
                  "min-w-0 flex-1 truncate font-mono text-xs",
                  (row.value === "不改动" || row.value === "—") && "text-muted-foreground",
                )}
                title={row.value}
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

function RecordList({ records }: { records: ScenarioRecord[] }) {
  return (
    <ul aria-label="切换记录列表" className="overflow-hidden">
      {records.map((record) => (
        <li key={record.id} className="flex items-center gap-3 border-t px-3 py-2 first:border-t-0">
          <time className="text-muted-foreground w-24 shrink-0 font-mono text-xs">{formatScenarioTime(record.at)}</time>
          <span className="min-w-0 flex-1 truncate text-sm" title={`${record.from ?? ""} → ${record.to}`}>
            {record.from ? `${record.from} → ${record.to}` : `切换到 ${record.to}`}
          </span>
          <Badge variant={recordVariant[record.state]}>{SCENARIO_RECORD_LABELS[record.state]}</Badge>
        </li>
      ))}
    </ul>
  );
}
