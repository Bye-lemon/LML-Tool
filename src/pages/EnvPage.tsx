import ProjectSessionPanel from "@/components/env/ProjectSessionPanel";
import EnvironmentScenesPanel from "@/components/env/EnvironmentScenesPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToolTab } from "@/hooks/useToolTab";
import { ToolConfigContent } from "./ToolConfigPage";
import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, RefreshCw } from "@/components/ui/fluent-icons";
import { useApplyEnvProfileMutation } from "@/hooks/useMutations";
import { useEnvConfigQuery, useEnvStatesQuery } from "@/hooks/useQueries";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { StaggerList } from "@/components/layout/motion";
import { Skeleton } from "@/components/ui/skeleton";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { Spinner } from "@/components/ui/spinner";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { colorForEnvProject } from "@/lib/envProjects";
import { ROUTES } from "@/lib/routes";
import { STATE_COPY } from "@/lib/state-copy";
import { toast } from "@/lib/toast";

interface EnvVarDto {
  name: string;
  value: string;
  persisted: boolean;
  persisted_value?: string | null;
  process_value?: string | null;
  source?: string;
  process_differs?: boolean;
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

function EnvVarRows({
  managerMeta,
  state,
  stateLoading,
}: {
  managerMeta: EnvManagerDisplay;
  state?: ManagerEnvStateDto;
  stateLoading: boolean;
}) {
  if (!state) {
    return stateLoading ? (
      <Skeleton className="h-16 w-full" aria-label="加载环境状态" />
    ) : (
      <p className="text-muted-foreground text-sm">环境状态未知，请刷新重试。</p>
    );
  }
  const fromState = state?.env_vars ?? [];
  const byName = new Map(fromState.map((ev) => [ev.name, ev]));
  const names = managerMeta.vars.length ? [...managerMeta.vars] : fromState.map((ev) => ev.name);

  if (names.length === 0) {
    return (
      <EmptyState
        className="border-0 bg-transparent px-0 py-2"
        illustration={<DrawerArt className="w-[132px]" />}
        title={STATE_COPY.empty.title}
        description="先给这个项目添加变量，它们会列在这里。"
        quote={STATE_COPY.empty.quote}
        quoteBy={STATE_COPY.empty.quoteBy}
      />
    );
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
              "bg-muted/30 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-lg border px-3 py-2 sm:grid-cols-[minmax(140px,auto)_1fr]",
              empty && "opacity-70",
            )}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="text-foreground font-mono text-xs font-medium">{name}</code>
              {ev?.persisted && (
                <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                  用户持久配置
                </Badge>
              )}
              {ev?.source === "process" && <Badge variant="outline">应用进程继承</Badge>}
            </div>
            <span className="text-muted-foreground truncate font-mono text-xs sm:text-right" title={value}>
              {value}
            </span>
            {ev?.process_differs && (
              <p className="text-muted-foreground col-span-2 text-xs break-all">
                应用进程值：{ev.process_value ?? "未设置"}
                。与用户持久配置不同；已打开的终端和其他应用需重新启动后继承新值。
              </p>
            )}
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
      <p className="text-muted-foreground text-sm">
        尚未配置 profile · 请在<strong className="text-foreground"> 环境变量 → Profile 管理 </strong>中添加
      </p>
    );
  }

  const activeProfile = profiles.find((profile) => profile.profile_id === applyingKey);
  const activeProfileLabel = activeProfile?.name || activeProfile?.profile_id || "";
  return (
    <>
      {applyingKey && (
        <p
          role="status"
          aria-label={`Profile 应用状态 ${managerMeta.label}`}
          aria-live="polite"
          aria-atomic="true"
          className="text-muted-foreground text-xs"
        >
          正在为 {managerMeta.label} 应用 Profile：{activeProfileLabel}…
        </p>
      )}
      <div className="responsive-cards gap-3">
        {profiles.map((p) => {
          const isActive = state?.matched_profile_id === p.profile_id;
          const label = p.name || p.profile_id;
          const summary = p.summary || "—";
          const isLoading = applyingKey === p.profile_id;

          return (
            <Button
              variant="ghost"
              size="bare"
              key={p.profile_id}
              type="button"
              disabled={applyingKey !== null}
              className={cn(
                "group bg-card interactive-card focus-windows flex flex-col rounded-md border border-l-[3px] p-4 text-left focus-visible:outline-none disabled:opacity-60",
                isActive && "border-foreground/40 bg-muted ring-foreground/10 ring-1",
                isLoading && "pointer-events-none opacity-75",
              )}
              style={{ "--env-accent": managerMeta.color, borderLeftColor: "var(--env-accent)" } as React.CSSProperties}
              onClick={() => onApply(managerMeta.id, p.profile_id)}
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <span className="leading-tight font-medium">{label}</span>
                {isActive && (
                  <Badge variant="success" className="shrink-0 gap-0.5 text-[10px]">
                    <Check className="h-3 w-3" />
                    当前
                  </Badge>
                )}
              </div>
              <code className="text-muted-foreground mb-2 block font-mono text-[11px]">{p.profile_id}</code>
              <span className="text-muted-foreground mb-3 line-clamp-2 flex-1 text-xs" title={summary}>
                {summary}
              </span>
              <span className="text-foreground inline-flex items-center gap-1.5 text-xs font-medium">
                {isLoading ? (
                  <>
                    <Spinner size="xs" />
                    提交中…
                  </>
                ) : isActive ? (
                  "重新应用"
                ) : (
                  "应用"
                )}
              </span>
            </Button>
          );
        })}
      </div>
    </>
  );
}

function EnvSection({
  managerMeta,
  envConfig,
  envStates,
  applyingKey,
  stateLoading,
  onApply,
}: {
  managerMeta: EnvManagerDisplay;
  envConfig: EnvConfigDto;
  envStates: ManagerEnvStateDto[];
  applyingKey: string | null;
  stateLoading: boolean;
  onApply: (manager: string, profileId: string) => void;
}) {
  const state = envStates.find((s) => s.manager === managerMeta.id);
  const managerCfg = getManagerEnvConfig(envConfig, managerMeta.id);
  const hasEnv = state?.effective_source === "env";

  return (
    <Card className="overflow-hidden" aria-labelledby={`env-section-${managerMeta.id}`}>
      <CardHeader
        className="bg-muted/20 flex flex-row flex-wrap items-center justify-between gap-3 border-b border-l-4 px-4 py-3"
        style={{ "--env-accent": managerMeta.color, borderLeftColor: "var(--env-accent)" } as React.CSSProperties}
      >
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="text-sm font-semibold" id={`env-section-${managerMeta.id}`}>
            {managerMeta.label}
          </h2>
          <span className="text-muted-foreground text-xs">
            {state ? (hasEnv ? "已设置" : "未设置") : stateLoading ? "加载中" : "状态未知"}
          </span>
        </div>
        {state?.active_profile_id ? (
          <span className="text-muted-foreground text-xs">
            上次应用 <code className="bg-muted rounded px-1 font-mono">{state.active_profile_id}</code>
          </span>
        ) : null}
      </CardHeader>
      <CardContent className="responsive-panels gap-4 p-0">
        <div className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">当前环境变量</h3>
          <EnvVarRows managerMeta={managerMeta} state={state} stateLoading={stateLoading} />
          {state && !state.matched_profile_id && (
            <p className="text-muted-foreground text-xs">当前环境未匹配已配置的 Profile。</p>
          )}
        </div>
        <div className="space-y-3 border-t p-4 lg:border-t-0 lg:border-l">
          <h3 className="text-sm font-semibold">选择 Profile</h3>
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

function UserEnvironmentPanel() {
  const { showAlert } = useModals();
  const applyEnvProfile = useApplyEnvProfileMutation();
  const {
    data: envConfig = { managers: [] } as EnvConfigDto,
    isLoading: configLoading,
    isFetching: configFetching,
    error: configError,
    refetch: refetchConfig,
  } = useEnvConfigQuery<EnvConfigDto>();
  const {
    data: envStates = [] as ManagerEnvStateDto[],
    refetch: refetchStates,
    isLoading: statesLoading,
    isFetching: statesFetching,
    error: statesError,
  } = useEnvStatesQuery<ManagerEnvStateDto[]>();

  const [applyingProfiles, setApplyingProfiles] = useState<Record<string, string>>({});
  const applyingManagers = useRef(new Set<string>());

  const loading = configLoading;
  const refreshing = (configFetching || statesFetching) && !configLoading;
  const error = configError ?? null;

  const loadData = useCallback(async () => {
    await Promise.all([refetchConfig({ throwOnError: true }), refetchStates({ throwOnError: true })]);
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
      if (applyingManagers.current.has(manager)) return;
      applyingManagers.current.add(manager);
      setApplyingProfiles((current) => ({ ...current, [manager]: profileId }));
      try {
        const msg = await applyEnvProfile.mutateAsync({ manager, profileId });
        toast.success("应用结果", msg);
        if (manager === "npm" || manager === "pip" || manager === "uv") {
          toast.info("环境变量已更新", "可在镜像加速页查看 registry / PyPI 是否与期望一致。");
        }
      } catch (err) {
        toast.error("应用失败", String(err));
      } finally {
        applyingManagers.current.delete(manager);
        setApplyingProfiles((current) => {
          const next = { ...current };
          delete next[manager];
          return next;
        });
      }
    },
    [applyEnvProfile],
  );

  const managerDisplays = useMemo(() => buildManagerDisplays(envConfig), [envConfig]);

  if (loading) {
    return (
      <div>
        <CardsPageSkeleton count={3} />
      </div>
    );
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" asChild>
          <Link to={`${ROUTES.toolchainsInstall}?tool=node`}>Node</Link>
        </Button>
        <Button type="button" variant="outline" size="sm" asChild>
          <Link to={`${ROUTES.toolchainsInstall}?tool=bun`}>Bun</Link>
        </Button>
        <Button type="button" variant="outline" size="sm" asChild>
          <Link to={`${ROUTES.toolchainsInstall}?tool=git`}>Git</Link>
        </Button>
        <Button type="button" variant="outline" size="sm" asChild>
          <Link to={ROUTES.mirrors}>镜像中心</Link>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={refreshing}
          onClick={handleRefresh}
        >
          {refreshing ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
          刷新
        </Button>
        {refreshing && (
          <span role="status" aria-label="环境状态刷新" aria-live="polite">
            正在刷新环境状态…
          </span>
        )}
      </div>

      <div className="relative space-y-4">
        {statesError && (
          <QueryErrorState title="读取环境状态失败" error={statesError} onRetry={() => void handleRefresh()} />
        )}
        {error ? (
          <QueryErrorState title="加载失败" error={error} onRetry={() => void handleRefresh()} />
        ) : managerDisplays.length === 0 ? (
          <EmptyState
            illustration={<DrawerArt className="w-[200px]" />}
            title={STATE_COPY.empty.title}
            description="新建环境变量项目后，各项目的变量会列在这里。"
            quote={STATE_COPY.empty.quote}
            quoteBy={STATE_COPY.empty.quoteBy}
            action={
              <Button asChild>
                <Link to="/env/projects">配置环境变量项目</Link>
              </Button>
            }
          />
        ) : (
          <StaggerList className="space-y-4">
            {managerDisplays.map((m, i) => (
              <div key={m.id}>
                {i > 0 && <Separator className="mb-4 lg:hidden" />}
                <EnvSection
                  managerMeta={m}
                  envConfig={envConfig}
                  envStates={statesError ? [] : envStates}
                  applyingKey={applyingProfiles[m.id] ?? null}
                  stateLoading={statesLoading}
                  onApply={handleApply}
                />
              </div>
            ))}
          </StaggerList>
        )}
      </div>
    </>
  );
}

export default function EnvPage() {
  const [activeTab, setActiveTab] = useToolTab(
    "/env",
    "user",
    {
      projects: "/env/projects",
      profiles: "/env/profiles",
    },
    ["session", "scenes"],
  );
  // Local panels are heavy and load native state, so mount them on first visit and
  // keep them mounted afterwards; switching tabs must not discard their drafts.
  const [mountedTabs, setMountedTabs] = useState<ReadonlySet<string>>(() => new Set([activeTab]));
  if (!mountedTabs.has(activeTab)) {
    setMountedTabs((current) => new Set(current).add(activeTab));
  }
  return (
    <PageShell>
      <ToolPageHead title="环境变量" help="应用用户环境变量后，请新开终端生效。" />
      <Tabs activationMode="manual" value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start" aria-label="环境变量">
          <TabsTrigger value="user">用户环境变量</TabsTrigger>
          <TabsTrigger value="session">项目会话</TabsTrigger>
          <TabsTrigger value="scenes">环境场景</TabsTrigger>
          <TabsTrigger value="projects">项目管理</TabsTrigger>
          <TabsTrigger value="profiles">Profile 管理</TabsTrigger>
        </TabsList>
        <TabsContent value="user">
          <UserEnvironmentPanel />
        </TabsContent>
        <TabsContent value="session" forceMount={mountedTabs.has("session")}>
          <ProjectSessionPanel />
        </TabsContent>
        <TabsContent value="scenes" forceMount={mountedTabs.has("scenes")}>
          <EnvironmentScenesPanel />
        </TabsContent>
        <TabsContent value="projects">
          <ToolConfigContent featureId="env-projects" />
        </TabsContent>
        <TabsContent value="profiles">
          <ToolConfigContent featureId="env" />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
