import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check } from "@/components/ui/fluent-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useModals } from "@/components/layout/ConfirmProvider";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ProfileCardsSkeleton } from "@/components/layout/PageSkeletons";
import { DrawerArt } from "@/components/layout/state-art";
import { StaggerList } from "@/components/layout/motion";
import { useApplyEnvProfileMutation } from "@/hooks/useMutations";
import { useEnvConfigQuery, useEnvStatesQuery } from "@/hooks/useQueries";
import { downloadBlob } from "@/lib/browser-download";
import { STATE_COPY } from "@/lib/state-copy";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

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
  vars: string[];
}

interface UserEnvironmentModel {
  config: EnvConfigDto;
  managers: EnvManagerDisplay[];
  states: ManagerEnvStateDto[];
  loading: boolean;
  refreshing: boolean;
  statesLoading: boolean;
  configError: unknown;
  statesError: unknown;
  applyingProfiles: Record<string, string>;
  refresh: () => Promise<void>;
  apply: (manager: string, profileId: string) => Promise<void>;
  exportEnvironment: () => void;
}

function buildManagerDisplays(envConfig: EnvConfigDto): EnvManagerDisplay[] {
  return envConfig.managers
    .map((m) => ({
      id: m.manager,
      label: m.label?.trim() || m.manager,
      vars: m.vars ?? [],
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
}

function managerConfig(envConfig: EnvConfigDto, manager: string): ManagerEnvConfigDto {
  return envConfig.managers.find((m) => m.manager === manager) ?? { manager, active: "", profiles: [] };
}

function managerStatus(state: ManagerEnvStateDto | undefined, loading: boolean, failed: boolean) {
  if (failed) return "状态未知";
  if (loading) return "加载中";
  if (!state) return "状态未知";
  if (state.matched_profile_id) return "已应用";
  return state.env_vars.some((item) => item.value.trim()) ? "已设置" : "未设置";
}

function sourceLabel(source: string | undefined) {
  if (!source) return "—";
  if (source === "env") return "用户环境变量";
  if (source === "process") return "应用进程";
  return source;
}

export function useUserEnvironment(): UserEnvironmentModel {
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
  const managerDisplays = useMemo(() => buildManagerDisplays(envConfig), [envConfig]);

  const refresh = useCallback(async () => {
    await Promise.all([refetchConfig(), refetchStates()]);
  }, [refetchConfig, refetchStates]);

  const apply = useCallback(
    async (manager: string, profileId: string) => {
      if (applyingManagers.current.has(manager)) return;
      applyingManagers.current.add(manager);
      setApplyingProfiles((current) => ({ ...current, [manager]: profileId }));
      try {
        await applyEnvProfile.mutateAsync({ manager, profileId });
        toast.success(`已应用 ${manager} 的 Profile`);
        await refetchStates();
      } catch (error) {
        await showAlert("应用 Profile 失败", String(error));
      } finally {
        applyingManagers.current.delete(manager);
        setApplyingProfiles((current) => {
          const next = { ...current };
          delete next[manager];
          return next;
        });
      }
    },
    [applyEnvProfile, refetchStates, showAlert],
  );

  const exportEnvironment = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      managers: managerDisplays.map((manager) => {
        const state = envStates.find((item) => item.manager === manager.id);
        return {
          manager: manager.id,
          label: manager.label,
          activeProfileId: state?.active_profile_id || null,
          matchedProfileId: state?.matched_profile_id || null,
          effectiveSource: state?.effective_source ?? null,
          variables: state?.env_vars ?? [],
        };
      }),
    };
    void downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }),
      `env-${Date.now()}.json`,
    );
  }, [envStates, managerDisplays]);

  return {
    config: envConfig,
    managers: managerDisplays,
    states: envStates,
    loading: configLoading,
    refreshing: configFetching || statesFetching,
    statesLoading,
    configError,
    statesError,
    applyingProfiles,
    refresh,
    apply,
    exportEnvironment,
  };
}

export default function UserEnvironmentPanel({ model }: { model: UserEnvironmentModel }) {
  const [detailId, setDetailId] = useState<string | null>(null);
  const visibleStates = model.statesError ? [] : model.states;
  const detailManager = model.managers.find((manager) => manager.id === detailId) ?? null;
  const detailState = visibleStates.find((state) => state.manager === detailId);
  const detailConfig = detailManager ? managerConfigFor(model, detailManager.id) : null;

  if (model.loading) return <ProfileCardsSkeleton count={3} />;

  return (
    <div className="space-y-3">
      {model.refreshing && (
        <span role="status" aria-label="环境状态刷新" aria-live="polite" aria-atomic="true">
          正在刷新环境状态…
        </span>
      )}
      {model.statesError ? (
        <QueryErrorState title="读取环境状态失败" error={model.statesError} onRetry={() => void model.refresh()} />
      ) : null}
      {model.configError ? (
        <QueryErrorState title="加载失败" error={model.configError} onRetry={() => void model.refresh()} />
      ) : model.managers.length === 0 ? (
        <EmptyState
          illustration={<DrawerArt className="w-[200px]" />}
          title={STATE_COPY.empty.title}
          description={STATE_COPY.empty.description}
          quote={STATE_COPY.empty.quote}
          quoteBy={STATE_COPY.empty.quoteBy}
          action={
            <Button asChild>
              <Link to="/env/projects">配置环境变量项目</Link>
            </Button>
          }
        />
      ) : (
        <div data-env-managers className="space-y-3">
          <StaggerList className="space-y-3">
            {model.managers.map((manager) => {
              const state = visibleStates.find((item) => item.manager === manager.id);
              return (
                <ManagerSection
                  key={manager.id}
                  manager={manager}
                  config={managerConfigFor(model, manager.id)}
                  state={state}
                  stateLoading={model.statesLoading}
                  statesFailed={!!model.statesError}
                  applyingProfile={model.applyingProfiles[manager.id] ?? null}
                  onApply={(profileId) => void model.apply(manager.id, profileId)}
                  onOpenDetails={() => setDetailId(manager.id)}
                />
              );
            })}
          </StaggerList>
        </div>
      )}
      {detailManager && (
        <ManagerDetails
          manager={detailManager}
          config={detailConfig}
          state={detailState}
          statesLoading={model.statesLoading}
          statesFailed={!!model.statesError}
          onClose={() => setDetailId(null)}
        />
      )}
    </div>
  );
}

function managerConfigFor(model: UserEnvironmentModel, managerId: string) {
  return managerConfig(model.config, managerId);
}

function ManagerSection({
  manager,
  config,
  state,
  stateLoading,
  statesFailed,
  applyingProfile,
  onApply,
  onOpenDetails,
}: {
  manager: EnvManagerDisplay;
  config: ManagerEnvConfigDto;
  state?: ManagerEnvStateDto;
  stateLoading: boolean;
  statesFailed: boolean;
  applyingProfile: string | null;
  onApply: (profileId: string) => void;
  onOpenDetails: () => void;
}) {
  const status = managerStatus(state, stateLoading, statesFailed);
  const fromState = state?.env_vars ?? [];
  const byName = new Map(fromState.map((item) => [item.name, item]));
  const names = manager.vars.length ? manager.vars : fromState.map((item) => item.name);
  const profiles = config.profiles ?? [];
  const applyingName = profiles.find((profile) => profile.profile_id === applyingProfile)?.name;
  return (
    <Card as="section" aria-labelledby={`env-manager-${manager.id}`} className="overflow-hidden">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <h2 id={`env-manager-${manager.id}`} className="text-[15px] leading-5 font-semibold">
          {manager.label}
        </h2>
        <div className="ms-auto flex items-center gap-2">
          <span className="text-muted-foreground text-xs">{status}</span>
          <Button type="button" variant="ghost" size="sm" aria-label={`${manager.label} 详情`} onClick={onOpenDetails}>
            详情
          </Button>
        </div>
      </header>
      <div className="responsive-panels gap-4 p-4">
        <div className="min-w-0 space-y-1.5">
          <h3 className="text-muted-foreground text-xs">当前环境变量</h3>
          {stateLoading ? (
            <Skeleton className="h-20 w-full" aria-label="加载环境状态" />
          ) : !state ? (
            <p className="text-muted-foreground text-sm">环境状态读取失败，请刷新重试。</p>
          ) : names.length === 0 ? (
            <EmptyState
              className="border-0 bg-transparent px-0 py-2"
              illustration={<DrawerArt className="w-[132px]" />}
              title={STATE_COPY.empty.title}
              description={STATE_COPY.empty.description}
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          ) : (
            <ul aria-label={`${manager.label} 当前环境变量`} className="overflow-hidden rounded-md border">
              {names.map((name) => {
                const item = byName.get(name);
                const value = item?.value?.trim() ? item.value : "未设置";
                const empty = !item?.value?.trim();
                return (
                  <li key={name} className={cn("border-t px-3 py-2 first:border-t-0", empty && "opacity-70")}>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <code className="font-mono text-xs font-medium">{name}</code>
                      {item?.persisted && (
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                          用户持久配置
                        </Badge>
                      )}
                      {item?.source === "process" && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                          应用进程继承
                        </Badge>
                      )}
                      <span
                        className="text-muted-foreground ms-auto max-w-full truncate font-mono text-xs"
                        title={value}
                      >
                        {value}
                      </span>
                    </div>
                    {item?.process_differs && (
                      <p className="text-muted-foreground mt-1 text-[11px] leading-4 break-all">
                        应用进程值：{item.process_value ?? "—"}
                        。与用户持久配置不同；已打开的终端和其他应用需重新启动后继承新值。
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="min-w-0 space-y-1.5">
          <h3 className="text-muted-foreground text-xs">选择 Profile</h3>
          {applyingProfile && (
            <p
              role="status"
              aria-label={`Profile 应用状态 ${manager.label}`}
              aria-live="polite"
              aria-atomic="true"
              className="text-muted-foreground text-xs"
            >
              正在为 {manager.label} 应用 Profile：{applyingName ?? applyingProfile}…
            </p>
          )}
          {profiles.length === 0 ? (
            <EmptyState
              className="px-3 py-6"
              title={STATE_COPY.unconfigured.title}
              description={STATE_COPY.unconfigured.description}
              action={
                <Button asChild variant="link" size="sm">
                  <Link to="/env/profiles">{STATE_COPY.unconfigured.action}</Link>
                </Button>
              }
            />
          ) : (
            <>
              <ul aria-label={`${manager.label} Profile`} className="overflow-hidden rounded-md border">
                {profiles.map((profile) => {
                  const isActive = state?.matched_profile_id === profile.profile_id;
                  const busy = applyingProfile === profile.profile_id;
                  const label = profile.name || profile.profile_id;
                  return (
                    <li
                      key={profile.profile_id}
                      className={cn(
                        "flex items-center gap-3 border-t px-3 py-2 first:border-t-0",
                        isActive && "border-l-primary bg-accent/40 border-l-[3px]",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm">{label}</span>
                          {isActive && (
                            <Badge variant="success" className="shrink-0 gap-0.5 px-1.5 py-0 text-[10px]">
                              <Check className="h-3 w-3" />
                              当前
                            </Badge>
                          )}
                        </div>
                        <span
                          className="text-muted-foreground block truncate font-mono text-[11px]"
                          title={profile.summary || profile.profile_id}
                        >
                          {profile.summary || profile.profile_id}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={isActive ? "secondary" : "outline"}
                        disabled={applyingProfile !== null}
                        aria-label={`${isActive ? "重新应用" : "应用"} Profile ${label}`}
                        onClick={() => onApply(profile.profile_id)}
                      >
                        {busy ? (
                          <>
                            <Spinner size="xs" />
                            提交中
                          </>
                        ) : isActive ? (
                          "重新应用"
                        ) : (
                          "应用"
                        )}
                      </Button>
                    </li>
                  );
                })}
              </ul>
              {state && !state.matched_profile_id && (
                <p className="text-muted-foreground text-xs">当前环境与已配置的 Profile 不一致。</p>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

function ManagerDetails({
  manager,
  config,
  state,
  statesLoading,
  statesFailed,
  onClose,
}: {
  manager: EnvManagerDisplay;
  config: ManagerEnvConfigDto | null;
  state?: ManagerEnvStateDto;
  statesLoading: boolean;
  statesFailed: boolean;
  onClose: () => void;
}) {
  const status = managerStatus(state, statesLoading, statesFailed);
  const names = config?.vars?.length ? config.vars : (state?.env_vars ?? []).map((item) => item.name);
  const facts: [string, string][] = [
    ["当前状态", status],
    ["变量", names.length ? names.join("、") : "—"],
    ["生效来源", sourceLabel(state?.effective_source)],
    ["上次应用", state?.active_profile_id || "—"],
    ["匹配 Profile", state?.matched_profile_id || "—"],
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="compact">
        <DialogHeader>
          <DialogTitle>{manager.label} 详情</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <dl className="divide-y overflow-hidden rounded-md border text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="flex gap-3 px-3 py-1.5">
                <dt className="text-muted-foreground w-24 shrink-0">{label}</dt>
                <dd className="min-w-0 break-all">{value}</dd>
              </div>
            ))}
          </dl>
        </DialogBody>
        <DialogFooter>
          <Button asChild variant="outline" size="sm">
            <Link to="/env/profiles">管理 Profile</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to="/env/projects">项目管理</Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
