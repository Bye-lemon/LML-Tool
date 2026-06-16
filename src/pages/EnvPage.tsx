import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const ENV_MANAGERS = [
  { id: "npm", label: "NPM", color: "#cb3837", vars: ["NPM_CONFIG_REGISTRY"] },
  { id: "pip", label: "PIP", color: "#3776ab", vars: ["PIP_INDEX_URL", "PIP_TRUSTED_HOST"] },
  { id: "uv", label: "UV", color: "#7c3aed", vars: ["UV_DEFAULT_INDEX", "UV_INDEX_URL"] },
  { id: "rustup", label: "Rustup", color: "#f74c00", vars: ["RUSTUP_DIST_SERVER", "RUSTUP_UPDATE_ROOT"] },
  {
    id: "openai",
    label: "OpenAI",
    color: "#10a37f",
    vars: ["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_ORG_ID"],
  },
] as const;

type EnvManagerMeta = (typeof ENV_MANAGERS)[number];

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
  active: string;
  profiles: EnvProfileSummaryDto[];
}

interface EnvConfigDto {
  managers: ManagerEnvConfigDto[];
}

const ENV_MANAGERS_SORTED = [...ENV_MANAGERS].sort((a, b) =>
  a.label.localeCompare(b.label, "en", { sensitivity: "base" })
);

function getManagerEnvConfig(envConfig: EnvConfigDto, manager: string): ManagerEnvConfigDto {
  return envConfig.managers.find((m) => m.manager === manager) ?? { manager, active: "", profiles: [] };
}

function EnvVarRows({ managerMeta, state }: { managerMeta: EnvManagerMeta; state?: ManagerEnvStateDto }) {
  const fromState = state?.env_vars ?? [];
  const byName = new Map(fromState.map((ev) => [ev.name, ev]));
  const names = managerMeta.vars.length ? [...managerMeta.vars] : fromState.map((ev) => ev.name);

  if (names.length === 0) {
    return <p className="env-vars-empty">暂无关联环境变量</p>;
  }

  return (
    <div className="env-vars-list">
      {names.map((name) => {
        const ev = byName.get(name);
        const value = ev?.value?.trim() ? ev.value : "未设置";
        const empty = !ev?.value?.trim();
        return (
          <div key={name} className={cn("env-var-row", empty && "is-empty")}>
            <code className="env-var-name">{name}</code>
            {ev?.persisted && <Badge className="env-var-badge border-0 px-1.5 py-0 text-[10px] font-semibold">持久</Badge>}
            <span className="env-var-value" title={value}>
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
  managerMeta: EnvManagerMeta;
  managerCfg: ManagerEnvConfigDto;
  state?: ManagerEnvStateDto;
  applyingKey: string | null;
  onApply: (manager: string, profileId: string) => void;
}) {
  const profiles = managerCfg.profiles ?? [];
  if (profiles.length === 0) {
    return (
      <p className="env-profiles-empty">
        尚未配置 profile · 请在<strong>设置 → 环境变量</strong>中添加
      </p>
    );
  }

  return (
    <div className="env-profile-grid">
      {profiles.map((p) => {
        const isActive =
          (state?.active_profile_id && state.active_profile_id === p.profile_id) || managerCfg.active === p.profile_id;
        const label = p.name || p.profile_id;
        const summary = p.summary || "—";
        const applyKey = `${managerMeta.id}:${p.profile_id}`;
        const isLoading = applyingKey === applyKey;

        return (
          <Button
            key={p.profile_id}
            type="button"
            variant="outline"
            disabled={isLoading}
            className={cn("env-profile-card h-auto", isActive && "is-active", isLoading && "is-loading")}
            style={{ "--env-accent": managerMeta.color } as React.CSSProperties}
            onClick={() => onApply(managerMeta.id, p.profile_id)}
          >
            <span className="env-profile-card-head">
              <span className="env-profile-name">{label}</span>
              {isActive && <Badge className="env-profile-active-tag border-0 bg-transparent px-2 py-0.5">当前</Badge>}
            </span>
            <code className="env-profile-id">{p.profile_id}</code>
            <span className="env-profile-summary" title={summary}>
              {summary}
            </span>
            <span className="env-profile-action">{isLoading ? "应用中…" : isActive ? "重新应用" : "应用"}</span>
          </Button>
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
  managerMeta: EnvManagerMeta;
  envConfig: EnvConfigDto;
  envStates: ManagerEnvStateDto[];
  applyingKey: string | null;
  onApply: (manager: string, profileId: string) => void;
}) {
  const state = envStates.find((s) => s.manager === managerMeta.id);
  const managerCfg = getManagerEnvConfig(envConfig, managerMeta.id);
  const hasEnv = state?.effective_source === "env";

  return (
    <Card
      className="env-section overflow-hidden rounded-lg border shadow-sm"
      style={{ "--env-accent": managerMeta.color } as React.CSSProperties}
      aria-labelledby={`env-section-${managerMeta.id}`}
    >
      <CardHeader className="env-section-head flex-row flex-wrap items-center justify-between space-y-0 border-b p-4">
        <div className="env-section-title-wrap">
          <h2 className="env-section-title" id={`env-section-${managerMeta.id}`}>
            {managerMeta.label}
          </h2>
          <Badge variant="outline" className={cn("env-section-status border", hasEnv && "is-set")}>
            {hasEnv ? "已设置" : "未设置"}
          </Badge>
        </div>
        {state?.active_profile_id ? (
          <span className="env-section-active">
            上次应用 <code>{state.active_profile_id}</code>
          </span>
        ) : null}
      </CardHeader>
      <CardContent className="env-section-body grid p-0">
        <div className="env-section-panel env-section-vars">
          <h3 className="env-section-subtitle">当前环境变量</h3>
          <EnvVarRows managerMeta={managerMeta} state={state} />
        </div>
        <div className="env-section-panel env-section-profiles">
          <h3 className="env-section-subtitle">选择 Profile</h3>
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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [envConfig, setEnvConfig] = useState<EnvConfigDto>({ managers: [] });
  const [envStates, setEnvStates] = useState<ManagerEnvStateDto[]>([]);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [cfg, states] = await Promise.all([
        invoke<EnvConfigDto>("load_env_config").catch(() => ({ managers: [] })),
        invoke<ManagerEnvStateDto[]>("get_env_states").catch(() => []),
      ]);
      setEnvConfig(cfg);
      setEnvStates(states);
      setError(null);
    } catch (e) {
      setError(String(e));
      throw e;
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await loadData();
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadData]);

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
        const msg = await invoke<string>("apply_env_profile", { manager, profileId });
        await showAlert("应用结果", msg);
        await loadData();
      } catch (err) {
        await showAlert("应用失败", String(err));
      } finally {
        setApplyingKey(null);
      }
    },
    [loadData, showAlert]
  );

  const lead = useMemo(
    () => (
      <>
        按类别查看当前 env 并选择 profile 写入 Windows 用户环境变量；配置在 <code>~/.lml-tool/config.toml</code> 的 [env]
        段。应用后请<strong>新开终端</strong>生效。
      </>
    ),
    []
  );

  return (
    <div className="env-page mx-auto max-w-6xl p-6">
      <ToolPageHead
        className="env-page-head"
        kicker="Environment"
        title="环境变量"
        lead={lead}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn("env-refresh-btn", refreshing && "is-loading")}
            disabled={refreshing}
            title="重新查询环境变量状态"
            onClick={handleRefresh}
          >
            <span className="env-refresh-icon" aria-hidden="true">
              <RefreshCw className="h-4 w-4" />
            </span>
            刷新
          </Button>
        }
      />
      <div className="env-board space-y-4" aria-live="polite">
        {loading ? (
          <p className="loading env-loading">
            <span className="spinner" />
            加载中…
          </p>
        ) : error ? (
          <p className="error">{error}</p>
        ) : (
          ENV_MANAGERS_SORTED.map((m) => (
            <EnvSection
              key={m.id}
              managerMeta={m}
              envConfig={envConfig}
              envStates={envStates}
              applyingKey={applyingKey}
              onApply={handleApply}
            />
          ))
        )}
      </div>
    </div>
  );
}
