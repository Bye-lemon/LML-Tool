import { useCallback } from "react";
import { Download, RefreshCw } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { LoadingOverlay } from "@/components/layout/motion";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { useModals } from "@/components/layout/ConfirmProvider";
import { InstallCommandBlock, InstallManualHint, InstallSection, InstallToolCard } from "@/components/toolchain";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useInstallNodeToolMutation, useInstallPythonToolMutation } from "@/hooks/useMutations";
import {
  useBunEcosystemQuery,
  useGitEcosystemQuery,
  useNodeEcosystemQuery,
  usePythonEcosystemQuery,
} from "@/hooks/useToolchainQueries";
import { getInstallConfirmToken } from "@/lib/tauri-commands";
import type { NodeInstallTool } from "@/types/toolchain";

function toolByName(tools: { name: string; available: boolean }[], name: string) {
  return tools.find((t) => t.name === name);
}

export default function InstallPage() {
  const { showConfirm, showAlert } = useModals();
  const installNode = useInstallNodeToolMutation();
  const installPython = useInstallPythonToolMutation();

  const nodeQuery = useNodeEcosystemQuery(null);
  const pythonQuery = usePythonEcosystemQuery(null);
  const bunQuery = useBunEcosystemQuery(null);
  const gitQuery = useGitEcosystemQuery();

  const isLoading = nodeQuery.isLoading || pythonQuery.isLoading || bunQuery.isLoading || gitQuery.isLoading;
  const isFetching = nodeQuery.isFetching || pythonQuery.isFetching || bunQuery.isFetching || gitQuery.isFetching;
  const error = nodeQuery.error ?? pythonQuery.error ?? bunQuery.error ?? gitQuery.error;

  const nodeData = nodeQuery.data;
  const pythonData = pythonQuery.data;
  const bunData = bunQuery.data;
  const gitData = gitQuery.data;

  const installingNode = installNode.isPending ? (installNode.variables?.tool ?? null) : null;
  const installingPython = installPython.isPending;

  const handleRefresh = useCallback(async () => {
    try {
      await Promise.all([nodeQuery.refetch(), pythonQuery.refetch(), bunQuery.refetch(), gitQuery.refetch()]);
    } catch (e) {
      await showAlert("刷新失败", String(e));
    }
  }, [nodeQuery, pythonQuery, bunQuery, gitQuery, showAlert]);

  const handleInstallNode = useCallback(
    async (tool: NodeInstallTool) => {
      const cmd = tool === "pnpm" ? "npm install -g pnpm@latest" : "corepack enable";
      const ok = await showConfirm("确认安装", `将执行白名单命令：\n\n${cmd}\n\n是否继续？`, {
        confirmText: "执行",
      });
      if (!ok) return;
      try {
        const token = await getInstallConfirmToken(tool);
        const res = await installNode.mutateAsync({ tool, confirmToken: token });
        await showAlert(res.success ? "安装完成" : "安装结果", res.message);
        await nodeQuery.refetch();
      } catch (err) {
        await showAlert("安装失败", String(err));
      }
    },
    [showConfirm, showAlert, installNode, nodeQuery],
  );

  const handleInstallUv = useCallback(async () => {
    const ok = await showConfirm("确认安装 uv", "将执行白名单命令：python -m pip install uv\n\n是否继续？", {
      confirmText: "执行",
    });
    if (!ok) return;
    try {
      const token = await getInstallConfirmToken("uv");
      const res = await installPython.mutateAsync({ tool: "uv", confirmToken: token });
      await showAlert(res.success ? "安装完成" : "安装结果", res.message);
      await pythonQuery.refetch();
    } catch (err) {
      await showAlert("安装失败", String(err));
    }
  }, [showConfirm, showAlert, installPython, pythonQuery]);

  if (isLoading) {
    return <CardsPageSkeleton count={4} />;
  }

  if (error) {
    return (
      <>
        <ToolPageHead kicker="工具链" title="工具安装" />
        <QueryErrorState title="检测失败" error={error} onRetry={() => void handleRefresh()} />
      </>
    );
  }

  const pnpm = nodeData ? toolByName(nodeData.tools, "pnpm") : undefined;
  const corepack = nodeData ? toolByName(nodeData.tools, "corepack") : undefined;
  const uv = pythonData ? toolByName(pythonData.tools, "uv") : undefined;
  const bun = bunData ? toolByName(bunData.tools, "bun") : undefined;
  const gh = gitData?.gh;
  const nvmDetected = nodeData?.nvm?.detected ?? false;

  return (
    <>
      <ToolPageHead
        kicker="工具链"
        title="工具安装"
        note="集中安装与启用开发工具；仅执行白名单命令，不会修改 PATH 或全局配置。"
      />

      <div className="relative space-y-5" aria-live="polite">
        <LoadingOverlay show={isFetching && !isLoading} label="刷新中…" />

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={isFetching} onClick={() => void handleRefresh()}>
            {isFetching ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
            重新检测
          </Button>
        </div>

        <Alert>
          <Download className="h-4 w-4" />
          <AlertDescription className="text-sm">
            本页仅提供受控安装入口。Node / Python 等基础运行时请从官方渠道安装；安装完成后回到各生态页查看检测结果。
          </AlertDescription>
        </Alert>

        <InstallSection title="Node 生态" note="通过 npm 全局或 corepack 启用包管理器。">
          <InstallToolCard
            title="pnpm"
            description="快速、节省磁盘空间的 npm 替代品。"
            command="npm install -g pnpm@latest"
            installed={pnpm?.available}
            installedLabel="已安装"
            installLabel="安装 pnpm（npm -g）"
            installing={installingNode === "pnpm"}
            onInstall={() => void handleInstallNode("pnpm")}
          />
          <InstallToolCard
            title="corepack"
            description="Node 自带的 Yarn / pnpm 版本管理器。"
            command="corepack enable"
            installed={corepack?.available}
            installedLabel="已启用"
            installLabel="启用 corepack"
            installing={installingNode === "corepack"}
            onInstall={() => void handleInstallNode("corepack")}
          />
          <InstallToolCard
            title="nvm-windows"
            description="Windows 上的 Node 多版本管理。"
            installed={nvmDetected}
            installedLabel="已检测到"
            manualOnly
            externalHref="https://github.com/coreybutler/nvm-windows"
            externalLabel="打开 nvm-windows"
            manualContent={
              <InstallManualHint>
                下载安装包后重新检测 Node 生态页中的 nvm 面板；本应用不会自动安装 nvm。
              </InstallManualHint>
            }
          />
        </InstallSection>

        <InstallSection title="Python 生态" note="通过 pip 安装 Python 工具。">
          <InstallToolCard
            title="uv"
            description="极快的 Python 包与项目管理器。"
            command="python -m pip install uv"
            installed={uv?.available}
            installLabel="安装 uv（python -m pip）"
            installing={installingPython}
            onInstall={() => void handleInstallUv()}
          />
        </InstallSection>

        <InstallSection title="Bun 生态" note="Bun 需通过官方安装脚本安装。">
          <InstallToolCard
            title="Bun"
            description="全能 JavaScript 运行时与工具链。"
            installed={bun?.available}
            manualOnly
            externalHref="https://bun.sh"
            externalLabel="打开 bun.sh"
            manualContent={
              <>
                <InstallManualHint>Windows PowerShell 安装命令：</InstallManualHint>
                <InstallCommandBlock>powershell -c &quot;irm bun.sh/install.ps1 | iex&quot;</InstallCommandBlock>
              </>
            }
          />
        </InstallSection>

        <InstallSection title="Git 工具链" note="Git 与 GitHub CLI 需手动安装。">
          <InstallToolCard
            title="GitHub CLI (gh)"
            description="在终端操作 GitHub 的官方 CLI。"
            installed={gh?.available}
            manualOnly
            externalHref="https://cli.github.com"
            externalLabel="打开 GitHub CLI"
            manualContent={<InstallManualHint>安装后回到 Git 工具链页验证 gh 版本与路径。</InstallManualHint>}
          />
        </InstallSection>
      </div>
    </>
  );
}
