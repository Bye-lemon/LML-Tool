import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ExternalLink, FolderOpen, RefreshCw, X } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { DataTableCard } from "@/components/layout/DataTableCard";
import {
  MonospacePath,
  ToolchainEffectiveValue,
  ToolchainRegistryLayersTable,
  ToolchainWarningsAlert,
} from "@/components/toolchain";
import { LoadingOverlay } from "@/components/layout/motion";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useBunEcosystemQuery } from "@/hooks/useToolchainQueries";
import { ROUTES } from "@/lib/routes";
import { isTauriRuntime } from "@/lib/tools";
import type { BunEcosystemDto } from "@/types/toolchain";

const BUN_PROJECT_DIR_KEY = "lml-tool-bun-project-dir";

function readStoredProjectDir(): string | null {
  try {
    return localStorage.getItem(BUN_PROJECT_DIR_KEY);
  } catch {
    return null;
  }
}

function BunContent({
  data,
  projectDir,
  refreshing,
  onPickProjectDir,
  onClearProjectDir,
  onRefresh,
}: {
  data: BunEcosystemDto;
  projectDir: string | null;
  refreshing: boolean;
  onPickProjectDir: () => void;
  onClearProjectDir: () => void;
  onRefresh: () => void;
}) {
  return (
    <div className="relative space-y-5" aria-live="polite">
      <LoadingOverlay show={refreshing} label="刷新中…" />

      <ToolchainWarningsAlert warnings={data.warnings} />

      <DataTableCard
        title="项目目录（bunfig.toml 溯源）"
        headerActions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={onPickProjectDir}>
              <FolderOpen className="h-4 w-4" />
              选择项目目录
            </Button>
            {projectDir ? (
              <Button type="button" variant="ghost" size="sm" onClick={onClearProjectDir}>
                <X className="h-4 w-4" />
                清除
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" disabled={refreshing} onClick={onRefresh}>
              {refreshing ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
              重新检测
            </Button>
          </>
        }
      >
        {projectDir ? (
          <div className="border-border/50 bg-muted/30 rounded-md border px-2.5 py-2">
            <MonospacePath value={projectDir} />
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">未选择项目目录，仅检测全局与用户级 registry 配置。</p>
        )}
      </DataTableCard>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">
          Registry 优先级：BUN_CONFIG_REGISTRY → ~/.bunfig.toml → 项目 bunfig.toml → bun pm config
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" asChild>
            <Link to={ROUTES.env}>
              <ExternalLink className="h-4 w-4" />
              环境变量
            </Link>
          </Button>
          <Button type="button" variant="outline" size="sm" asChild>
            <Link to={ROUTES.mirrors}>
              <ExternalLink className="h-4 w-4" />
              镜像中心
            </Link>
          </Button>
        </div>
      </div>

      <DataTableCard title="Registry 溯源" flush>
        <ToolchainEffectiveValue label="有效 registry" value={data.effective_registry} empty="未设置 / 使用默认" />
        {data.bunfig_path ? <ToolchainEffectiveValue label="主要 bunfig" value={data.bunfig_path} /> : null}
        <ToolchainRegistryLayersTable layers={data.registry_layers} />
      </DataTableCard>
    </div>
  );
}

export default function BunPage() {
  const { showAlert } = useModals();
  const [projectDir, setProjectDir] = useState<string | null>(() => readStoredProjectDir());
  const { data, isLoading, isFetching, error, refetch } = useBunEcosystemQuery(projectDir);

  const refreshing = isFetching && !isLoading;

  const persistProjectDir = useCallback((dir: string | null) => {
    setProjectDir(dir);
    try {
      if (dir) localStorage.setItem(BUN_PROJECT_DIR_KEY, dir);
      else localStorage.removeItem(BUN_PROJECT_DIR_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const handlePickProjectDir = useCallback(async () => {
    if (!isTauriRuntime()) {
      await showAlert("不可用", "选择目录需要在 Tauri 桌面环境中运行。");
      return;
    }
    try {
      const picked = await openDialog({ directory: true, multiple: false });
      if (typeof picked === "string" && picked.trim()) {
        persistProjectDir(picked);
      }
    } catch (e) {
      await showAlert("选择目录失败", String(e));
    }
  }, [showAlert, persistProjectDir]);

  const handleClearProjectDir = useCallback(() => {
    persistProjectDir(null);
  }, [persistProjectDir]);

  const handleRefresh = useCallback(async () => {
    try {
      await refetch();
    } catch (e) {
      await showAlert("刷新失败", String(e));
    }
  }, [refetch, showAlert]);

  if (isLoading) {
    return <CardsPageSkeleton count={3} />;
  }

  if (error) {
    return (
      <>
        <ToolPageHead kicker="Bun" title="Bun 生态" />
        <QueryErrorState title="检测失败" error={error} onRetry={() => void handleRefresh()} />
      </>
    );
  }

  return (
    <>
      <ToolPageHead
        kicker="Bun"
        title="Bun 生态"
        note="Registry 优先级：BUN_CONFIG_REGISTRY → ~/.bunfig.toml → 项目 bunfig.toml → bun pm config"
      />
      <BunContent
        data={data!}
        projectDir={projectDir}
        refreshing={refreshing}
        onPickProjectDir={() => void handlePickProjectDir()}
        onClearProjectDir={handleClearProjectDir}
        onRefresh={() => void handleRefresh()}
      />
    </>
  );
}
