import { useCallback, useMemo, useState } from "react";
import { Check, RefreshCw } from "lucide-react";
import { useApplyEnvProfileMutation } from "@/hooks/useMutations";
import { useEnvConfigQuery, useEnvStatesQuery } from "@/hooks/useQueries";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { LoadingOverlay } from "@/components/layout/motion";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { Spinner } from "@/components/ui/spinner";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { colorForEnvProject } from "@/lib/envProjects";

interface EnvVarDto {
  name: string;
  value: string;
  persisted: boolean;
}

interface ManagerEnvStateDto {
  manager: string;
  env_vars: EnvVarDto[];
  effective_value: string;
  effective_source: string;
  active_profile_id: string;
  matched_profile_id?: string | null;
}

interface EnvProfileSummaryDto {
  profile_id: string;
  name: string;
  summary: string;
}

interface ManagerEnvConfigDto {
  manager: string;
  label?: string;
  vars?: string[];
  active: string;
  profiles: EnvProfileSummaryDto[];
}

interface EnvConfigDto {
  managers: ManagerEnvConfigDto[];
}

interface EnvManagerDisplay {
  id: string;
  label: string;
  color: string;
  vars: string[];
}

function buildManagerDisplays(envConfig: EnvConfigDto): EnvManagerDisplay[] {
  return envConfig.managers
    .map((m) => ({
      id: m.manager,
      label: m.label?.trim() || m.manager,
      color: colorForEnvProject(m.manager),
      vars: m.vars ?? [],
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
}

function getManagerEnvConfig(envConfig: EnvConfigDto, manager: string): ManagerEnvConfigDto {
  return envConfig.managers.find((m) => m.manager === manager) ?? { manager, active: "", profiles: [] };
}

function EnvVarRows({ managerMeta, state }: { managerMeta: EnvManagerDisplay; state?: ManagerEnvStateDto }) {
  const fromState = state?.env_vars ?? [];
  const byName = new Map(fromState.map((ev) => [ev.name, ev]));
  const names = managerMeta.vars.length ? [...managerMeta.vars] : fromState.map((ev) => ev.name);

  if (names.length === 0) {
    return <p className="text-sm text-muted-foreground">暂无关联环境变量</p>;
  }

  return (
    <div className="space-y-2">
      {names.map((name) => {
        const ev = byName.get(name);
        const value = ev?.value?.trim() ? ev.value : "未设置";
        const empty = !ev?.value?.trim();
        return (
          <div
            key={name}
            className={cn(
              "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 sm:grid-cols-[minmax(140px,auto)_1fr]",
              empty && "opacity-70",
            )}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="font-mono text-xs font-medium text-foreground">{name}</code>
              {ev?.persisted && (
                <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                  持久
                </Badge>
              )}
            </div>
            <span className="truncate font-mono text-xs text-muted-foreground sm:text-right" title={value}>
              {value}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ProfileCards({
  managerMeta,
  managerCfg,
  state,
  applyingKey,
  onApply,
}: {
  managerMeta: EnvManagerDisplay;
  managerCfg: ManagerEnvConfigDto;
  state?: ManagerEnvStateDto;
  applyingKey: string | null;
  onApply: (manager: string, profileId: string) => void;
}) {
  const profiles = managerCfg.profiles ?? [];
  if (profiles.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        尚未配置 profile · 请在<strong className="text-foreground"> 设置 → 环境变量 </strong>中添加
      </p>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {profiles.map((p) => {
        const isActive =
          (state?.active_profile_id && state.active_profile_id === p.profile_id) || managerCfg.active === p.profile_id;
        const label = p.name || p.profile_id;
        const summary = p.summary || "—";
        const applyKey = `${managerMeta.id}:${p.profile_id}`;
        const isLoading = applyingKey === applyKey;

        return (
          <button
            key={p.profile_id}
            type="button"
            disabled={isLoading}
            className={cn(
              "group flex flex-col rounded-xl border border-l-[3px] bg-card p-4 text-left transition-all duration-200 hover:border-primary/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
              isActive && "border-primary/60 bg-primary/5 ring-1 ring-primary/20",
              isLoading && "pointer-events-none opacity-75",
            )}
            style={{ "--env-accent": managerMeta.color, borderLeftColor: "var(--env-accent)" } as React.CSSProperties}
            onClick={() => onApply(managerMeta.id, p.profile_id)}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <span className="font-medium leading-tight">{label}</span>
              {isActive && (
                <Badge variant="success" className="shrink-0 gap-0.5 text-[10px]">
                  <Check className="h-3 w-3" />
                  当前
                </Badge>
              )}
            </div>
            <code className="mb-2 block font-mono text-[11px] text-muted-foreground">{p.profile_id}</code>
            <span className="mb-3 line-clamp-2 flex-1 text-xs text-muted-foreground" title={summary}>
              {summary}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
              {isLoading ? (
                <>
                  <Spinner size="xs" />
                  应用中…
                </>
              ) : isActive ? (
                "重新应用"
              ) : (
                "点击应用 →"
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function EnvSection({
  managerMeta,
  envConfig,
  envStates,
  applyingKey,
  onApply,
}: {
  managerMeta: EnvManagerDisplay;
  envConfig: EnvConfigDto;
  envStates: ManagerEnvStateDto[];
  applyingKey: string | null;
  onApply: (manager: string, profileId: string) => void;
}) {
  const state = envStates.find((s) => s.manager === managerMeta.id);
  const managerCfg = getManagerEnvConfig(envConfig, managerMeta.id);
  const hasEnv = state?.effective_source === "env";

  return (
    <Card className="overflow-hidden" aria-labelledby={`env-section-${managerMeta.id}`}>
      <CardHeader
        className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-l-4 bg-muted/20 px-5 py-4"
        style={{ "--env-accent": managerMeta.color, borderLeftColor: "var(--env-accent)" } as React.CSSProperties}
      >
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold" id={`env-section-${managerMeta.id}`}>
            {managerMeta.label}
          </h2>
          <Badge variant={hasEnv ? "success" : "outline"}>{hasEnv ? "已设置" : "未设置"}</Badge>
        </div>
        {state?.active_profile_id ? (
          <span className="text-xs text-muted-foreground">
            上次应用 <code className="rounded bg-muted px-1 font-mono">{state.active_profile_id}</code>
          </span>
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-6 p-0 lg:grid-cols-2">
        <div className="space-y-3 p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">当前环境变量</h3>
          <EnvVarRows managerMeta={managerMeta} state={state} />
        </div>
        <div className="space-y-3 border-t p-5 lg:border-l lg:border-t-0">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">选择 Profile</h3>
          <ProfileCards
            managerMeta={managerMeta}
            managerCfg={managerCfg}
            state={state}
            applyingKey={applyingKey}
            onApply={onApply}
          />
        </div>
      </CardContent>
    </Card>
  );
}

export default function EnvPage() {
  const { showAlert } = useModals();
  const applyEnvProfile = useApplyEnvProfileMutation();
  const {
    data: envConfig = { managers: [] } as EnvConfigDto,
    isLoading: configLoading,
    isFetching: configFetching,
    error: configError,
    refetch: refetchConfig,
  } = useEnvConfigQuery<EnvConfigDto>();
  const { data: envStates = [] as ManagerEnvStateDto[], refetch: refetchStates } =
    useEnvStatesQuery<ManagerEnvStateDto[]>();

  const [applyingKey, setApplyingKey] = useState<string | null>(null);

  const loading = configLoading;
  const refreshing = configFetching && !configLoading;
  const error = configError ?? null;

  const loadData = useCallback(async () => {
    await Promise.all([refetchConfig(), refetchStates()]);
  }, [refetchConfig, refetchStates]);

  const handleRefresh = useCallback(async () => {
    try {
      await loadData();
    } catch (e) {
      await showAlert("刷新失败", String(e));
    }
  }, [loadData, showAlert]);

  const handleApply = useCallback(
    async (manager: string, profileId: string) => {
      const key = `${manager}:${profileId}`;
      setApplyingKey(key);
      try {
        const msg = await applyEnvProfile.mutateAsync({ manager, profileId });
        await showAlert("应用结果", msg);
      } catch (err) {
        await showAlert("应用失败", String(err));
      } finally {
        setApplyingKey(null);
      }
    },
    [showAlert, applyEnvProfile],
  );

  const managerDisplays = useMemo(() => buildManagerDisplays(envConfig), [envConfig]);

  const lead = useMemo(
    () => (
      <>
        按项目查看当前 env 并选择 profile 写入 Windows 用户环境变量；可在设置中创建自定义项目。配置位于{" "}
        <code>~/.lml-tool/config.toml</code> 的 [env] 段。应用后请<strong>新开终端</strong>生效。
      </>
    ),
    [],
  );

  if (loading) {
    return (
      <PageShell noEnter>
        <CardsPageSkeleton count={3} />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <ToolPageHead
        kicker="Environment"
        title="环境变量"
        lead={lead}
        actions={
          <Button type="button" variant="outline" size="sm" disabled={refreshing} onClick={handleRefresh}>
            {refreshing ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
            刷新
          </Button>
        }
      />

      <div className="relative space-y-5" aria-live="polite">
        <LoadingOverlay show={refreshing} label="刷新中…" />
        {error ? (
          <QueryErrorState title="加载失败" error={error} onRetry={() => void handleRefresh()} />
        ) : managerDisplays.length === 0 ? (
          <EmptyState
            title="暂无环境变量项目"
            description="请在 设置 → 环境变量 中配置内置或自定义项目。"
          />
        ) : (
          managerDisplays.map((m, i) => (
            <div
              key={m.id}
              className="env-stagger-item animate-fade-in-up motion-reduce:animate-none"
              style={{ "--stagger-index": i } as React.CSSProperties}
            >
              {i > 0 && <Separator className="mb-5 lg:hidden" />}
              <EnvSection
                managerMeta={m}
                envConfig={envConfig}
                envStates={envStates}
                applyingKey={applyingKey}
                onApply={handleApply}
              />
            </div>
          ))
        )}
      </div>
    </PageShell>
  );
}
