import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ExternalLink, FolderOpen, RefreshCw, X } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { DataTableCard } from "@/components/layout/DataTableCard";
import { LoadingOverlay } from "@/components/layout/motion";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { useModals } from "@/components/layout/ConfirmProvider";
import {
  MonospacePath,
  PathField,
  PipMismatchAlert,
  PythonInstallsTable,
  ToolchainEffectiveValue,
  ToolchainRegistryLayersTable,
  ToolchainToolCard,
  ToolchainWarningsAlert,
} from "@/components/toolchain";
import { ModalMessageBody } from "@/lib/modal-message";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useApplyPreferredPythonMutation } from "@/hooks/useMutations";
import { usePythonEcosystemQuery } from "@/hooks/useToolchainQueries";
import { getPreferredPythonConfirmToken } from "@/lib/tauri-commands";
import { ROUTES } from "@/lib/routes";
import { isTauriRuntime } from "@/lib/tools";
import type { PythonEcosystemDto } from "@/types/toolchain";

const PYTHON_PROJECT_DIR_KEY = "lml-tool-python-project-dir";

function readStoredProjectDir(): string | null {
  try {
    return localStorage.getItem(PYTHON_PROJECT_DIR_KEY);
  } catch {
    return null;
  }
}

function PythonContent({
  data,
  projectDir,
  refreshing,
  applyingPath,
  onPickProjectDir,
  onClearProjectDir,
  onRefresh,
  onApplyPreferred,
}: {
  data: PythonEcosystemDto;
  projectDir: string | null;
  refreshing: boolean;
  applyingPath: string | null;
  onPickProjectDir: () => void;
  onClearProjectDir: () => void;
  onRefresh: () => void;
  onApplyPreferred: (path: string) => void;
}) {
  return (
    <div className="relative space-y-5" aria-live="polite">
      <LoadingOverlay show={refreshing} label="刷新中…" />

      <ToolchainWarningsAlert warnings={data.warnings} />

      <PipMismatchAlert
        pipMatch={data.pip_match}
        hasPreferred={Boolean(data.preferred_python)}
        pathApplied={data.path_applied}
      />

      <DataTableCard title="Python 安装" flush>
        <div className="border-border/40 grid min-w-0 gap-4 border-b px-5 py-4 sm:grid-cols-2">
          <PathField label="首选 Python" value={data.default_python} empty="未设置" truncate />
          <PathField label="PATH 默认" value={data.path_default_python} empty="未检测到" truncate />
        </div>

        <PythonInstallsTable
          installs={data.python_installs}
          pathDefaultPython={data.path_default_python}
          pathApplied={data.path_applied}
          applyingPath={applyingPath}
          onApplyPreferred={onApplyPreferred}
        />

      </DataTableCard>

      {data.tools.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {data.tools.map((tool) => (
            <ToolchainToolCard key={tool.name} title={tool.name} tool={tool} />
          ))}
        </div>
      ) : null}

      <DataTableCard
        title="项目目录（pyproject.toml / uv.toml 溯源）"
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
        ) : null}
      </DataTableCard>

      <div className="flex flex-wrap items-center justify-end gap-2">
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

      <DataTableCard title="PyPI / 索引溯源" flush>
        <ToolchainEffectiveValue label="有效索引 URL" value={data.effective_pypi} empty="未设置 / 使用默认 PyPI" />
        <ToolchainRegistryLayersTable layers={data.pypi_layers} />
      </DataTableCard>
    </div>
  );
}

export default function PythonPage() {
  const { showAlert } = useModals();
  const applyPreferred = useApplyPreferredPythonMutation();
  const [projectDir, setProjectDir] = useState<string | null>(() => readStoredProjectDir());
  const [applyingPath, setApplyingPath] = useState<string | null>(null);
  const [pendingPreferredPath, setPendingPreferredPath] = useState<string | null>(null);
  const { data, isLoading, isFetching, error, refetch } = usePythonEcosystemQuery(projectDir);

  const refreshing = isFetching && !isLoading;

  const persistProjectDir = useCallback((dir: string | null) => {
    setProjectDir(dir);
    try {
      if (dir) localStorage.setItem(PYTHON_PROJECT_DIR_KEY, dir);
      else localStorage.removeItem(PYTHON_PROJECT_DIR_KEY);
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

  const handleApplyPreferred = useCallback((path: string) => {
    setPendingPreferredPath(path);
  }, []);

  const handleConfirmPreferred = useCallback(async () => {
    const path = pendingPreferredPath;
    if (!path) return;

    setPendingPreferredPath(null);
    setApplyingPath(path);
    try {
      const token = await getPreferredPythonConfirmToken(path);
      const res = await applyPreferred.mutateAsync({ path, confirmToken: token });
      await showAlert("已更新", res.message);
      await refetch();
    } catch (err) {
      await showAlert("操作失败", String(err));
    } finally {
      setApplyingPath(null);
    }
  }, [pendingPreferredPath, showAlert, applyPreferred, refetch]);

  if (isLoading) {
    return <CardsPageSkeleton count={3} />;
  }

  if (error) {
    return (
      <>
        <ToolPageHead kicker="Python" title="Python 生态" />
        <QueryErrorState title="检测失败" error={error} onRetry={() => void handleRefresh()} />
      </>
    );
  }

  return (
    <>
      <ToolPageHead kicker="Python" title="Python 生态" />
      <PythonContent
        data={data!}
        projectDir={projectDir}
        refreshing={refreshing}
        applyingPath={applyingPath}
        onPickProjectDir={() => void handlePickProjectDir()}
        onClearProjectDir={handleClearProjectDir}
        onRefresh={() => void handleRefresh()}
        onApplyPreferred={handleApplyPreferred}
      />

      <AlertDialog open={pendingPreferredPath != null} onOpenChange={(open) => !open && setPendingPreferredPath(null)}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>设为首选 Python</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <ModalMessageBody message={pendingPreferredPath ?? ""} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmPreferred()}>设为首选</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
