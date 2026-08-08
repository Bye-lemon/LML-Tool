import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, RefreshCw } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { DataTableCard } from "@/components/layout/DataTableCard";
import { LoadingOverlay } from "@/components/layout/motion";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { useModals } from "@/components/layout/ConfirmProvider";
import {
  DiscoveredToolsTable,
  PathField,
  PathGovernancePanel,
  PipMismatchAlert,
  ToolchainWarningsAlert,
} from "@/components/toolchain";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAppendUserPathMutation } from "@/hooks/useMutations";
import { useDevEnvironmentQuery } from "@/hooks/useToolchainQueries";
import { getInstallConfirmToken } from "@/lib/tauri-commands";
import { ROUTES } from "@/lib/routes";
import type { DiscoveredToolDto } from "@/types/toolchain";

export default function DevEnvPage() {
  const { showConfirm, showAlert } = useModals();
  const appendUserPath = useAppendUserPathMutation();
  const { data, isLoading, isFetching, error, refetch } = useDevEnvironmentQuery();
  const [appendingTool, setAppendingTool] = useState<string | null>(null);

  const refreshing = isFetching && !isLoading;

  const handleRefresh = useCallback(async () => {
    try {
      await refetch();
    } catch (e) {
      await showAlert("刷新失败", String(e));
    }
  }, [refetch, showAlert]);

  const handleAppendPath = useCallback(
    async (tool: DiscoveredToolDto) => {
      const dir = tool.path_dir_hint?.trim() || tool.path_off_path || "";
      const ok = await showConfirm(
        "加入用户 PATH",
        `将把以下目录追加到 Windows 用户环境变量 PATH（HKCU）：\n\n${dir}\n\n仅影响当前用户，不会修改系统级 PATH。是否继续？`,
        { confirmText: "追加" },
      );
      if (!ok) return;

      setAppendingTool(tool.name);
      try {
        const token = await getInstallConfirmToken(`path-${tool.name}`);
        const res = await appendUserPath.mutateAsync({ tool: tool.name, confirmToken: token });
        await showAlert(res.already_present ? "已在 PATH 中" : "已更新 PATH", res.message);
        await refetch();
      } catch (err) {
        await showAlert("操作失败", String(err));
      } finally {
        setAppendingTool(null);
      }
    },
    [showConfirm, showAlert, appendUserPath, refetch],
  );

  if (isLoading) {
    return <CardsPageSkeleton count={3} />;
  }

  if (error) {
    return (
      <>
        <ToolPageHead kicker="工具链" title="开发环境" />
        <QueryErrorState title="检测失败" error={error} onRetry={() => void handleRefresh()} />
      </>
    );
  }

  const pathTotal = data!.path_governance.process.total;
  const offPathCount = data!.tools.filter((t) => t.visibility === "off_path").length;
  const missingCount = data!.tools.filter((t) => t.visibility === "not_found").length;

  const ecosystemLinks = [
    { to: ROUTES.toolchainsNode, label: "Node 溯源" },
    { to: ROUTES.toolchainsPython, label: "Python 溯源" },
    { to: ROUTES.toolchainsBun, label: "Bun 溯源" },
    { to: ROUTES.toolchainsGit, label: "Git 配置" },
  ];

  return (
    <>
      <ToolPageHead kicker="工具链" title="开发环境" />

      <div className="relative space-y-5" aria-live="polite">
        <LoadingOverlay show={refreshing} label="刷新中…" />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground text-sm">
            当前进程 PATH 共 {pathTotal} 项；{offPathCount} 个工具未进 PATH，{missingCount} 个未找到。
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" asChild>
              <Link to={ROUTES.toolchainsInstall}>
                <ExternalLink className="h-4 w-4" />
                工具安装
              </Link>
            </Button>
            <Button type="button" variant="outline" size="sm" asChild>
              <Link to={ROUTES.env}>
                <ExternalLink className="h-4 w-4" />
                环境变量
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              {refreshing ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
              重新检测
            </Button>
          </div>
        </div>

        <PipMismatchAlert pipMatch={data!.pip_match} />

        <ToolchainWarningsAlert warnings={data!.warnings} variant="warning" />

        <DataTableCard title="PATH 治理" flush>
          <PathGovernancePanel governance={data!.path_governance} onRefresh={() => void refetch()} />
        </DataTableCard>

        <DataTableCard title="CLI 工具可见性" flush>
          <DiscoveredToolsTable
            tools={data!.tools}
            appendingTool={appendingTool}
            onAppendPath={(tool) => void handleAppendPath(tool)}
          />
        </DataTableCard>

        <DataTableCard title="Python 摘要">
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <PathField label="首选 Python" value={data!.default_python} empty="未设置" truncate />
            <PathField label="PATH 默认" value={data!.path_default_python} empty="未检测到" truncate />
          </div>
        </DataTableCard>

        <nav
          aria-label="生态页快捷入口"
          className="border-border/50 bg-muted/15 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5"
        >
          {ecosystemLinks.map((link, index) => (
            <span key={link.to} className="flex items-center gap-2">
              {index > 0 ? (
                <span className="text-muted-foreground/50 text-xs" aria-hidden>
                  ·
                </span>
              ) : null}
              <Link
                to={link.to}
                className="text-primary hover:bg-primary/10 rounded-md px-2 py-1 text-sm font-medium underline-offset-4 transition-colors hover:underline"
              >
                {link.label}
              </Link>
            </span>
          ))}
        </nav>
      </div>
    </>
  );
}
