import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, ExternalLink, FolderOpen, GitBranch, Package, RefreshCw, Settings2, X } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { DataTableCard } from "@/components/layout/DataTableCard";
import {
  InlineCommand,
  MonospacePath,
  PathField,
  ToolchainRegistryLayersTable,
  ToolchainWarningsAlert,
  TableBody,
  TableHeader,
  ToolchainEmptyState,
  ToolchainTable,
  ToolchainTableCell,
  ToolchainTableHead,
  ToolchainTableHeaderRow,
  ToolchainTableRow,
} from "@/components/toolchain";
import { LoadingOverlay } from "@/components/layout/motion";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useNvmUseMutation } from "@/hooks/useMutations";
import { useNodeEcosystemQuery } from "@/hooks/useToolchainQueries";
import { getInstallConfirmToken } from "@/lib/tauri-commands";
import { ROUTES } from "@/lib/routes";
import { isTauriRuntime } from "@/lib/tools";
import type { NodeEcosystemDto, NvmStatusDto, ToolVersionDto } from "@/types/toolchain";

const NODE_PROJECT_DIR_KEY = "lml-tool-node-project-dir";

function readStoredProjectDir(): string | null {
  try {
    return localStorage.getItem(NODE_PROJECT_DIR_KEY);
  } catch {
    return null;
  }
}

function toolByName(tools: ToolVersionDto[], name: string) {
  return tools.find((t) => t.name === name);
}

function NvmPanel({
  nvm,
  nodeTool,
  nvmWarnings,
  switchingVersion,
  onSwitch,
}: {
  nvm: NvmStatusDto;
  nodeTool?: ToolVersionDto;
  nvmWarnings: string[];
  switchingVersion: string | null;
  onSwitch: (version: string) => void;
}) {
  const conflict =
    nvm.detected &&
    nodeTool?.path &&
    !nvm.node_from_nvm &&
    (/program files/i.test(nodeTool.path) || /nodejs/i.test(nodeTool.path));

  if (!nvm.detected) {
    return (
      <div className="space-y-4">
        <ToolchainWarningsAlert warnings={nvmWarnings} variant="destructive" />
        <DataTableCard title="版本管理（nvm）">
          <p className="text-muted-foreground text-sm">
            未检测到 nvm-windows。请前往{" "}
            <Link to={ROUTES.toolchainsInstall} className="text-primary underline-offset-4 hover:underline">
              工具安装
            </Link>{" "}
            查看安装说明，或忽略本节。
          </p>
        </DataTableCard>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ToolchainWarningsAlert warnings={nvmWarnings} variant="destructive" />

      {conflict ? (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Node 路径冲突</AlertTitle>
          <AlertDescription className="text-foreground">
            <p className="text-muted-foreground">
              当前 <InlineCommand>node</InlineCommand> 不在 nvm 符号链接目录下（
              <span className="font-mono text-[11px] break-all">{nodeTool?.path}</span>）。切换 nvm
              版本后，请在新终端验证 <InlineCommand>node -v</InlineCommand>，并检查 PATH 是否仍指向独立安装的 Node。
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      <DataTableCard title="版本管理（nvm-windows）" flush>
        <div className="border-border/40 grid gap-2 border-b px-5 py-4 text-sm sm:grid-cols-2">
          <PathField label="NVM_HOME" value={nvm.home} />
          <PathField label="NVM_SYMLINK" value={nvm.symlink} />
        </div>

        {nvm.versions.length > 0 ? (
          <ToolchainTable>
            <TableHeader>
              <ToolchainTableHeaderRow>
                <ToolchainTableHead>版本</ToolchainTableHead>
                <ToolchainTableHead>状态</ToolchainTableHead>
                <ToolchainTableHead align="right">操作</ToolchainTableHead>
              </ToolchainTableHeaderRow>
            </TableHeader>
            <TableBody>
              {nvm.versions.map((item, index) => (
                <ToolchainTableRow key={item.version} staggerIndex={index}>
                  <ToolchainTableCell className="font-mono text-xs">{item.version}</ToolchainTableCell>
                  <ToolchainTableCell>
                    {item.active ? (
                      <Badge variant="success" className="text-[10px]">
                        当前
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground text-xs">—</span>
                    )}
                  </ToolchainTableCell>
                  <ToolchainTableCell align="right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={item.active || switchingVersion === item.version}
                      onClick={() => onSwitch(item.version)}
                    >
                      {switchingVersion === item.version ? <Spinner size="xs" /> : null}
                      切换
                    </Button>
                  </ToolchainTableCell>
                </ToolchainTableRow>
              ))}
            </TableBody>
          </ToolchainTable>
        ) : (
          <ToolchainEmptyState message="未解析到已安装版本列表" />
        )}

        <div className="px-5 py-4">
          <Alert>
            <AlertDescription className="text-sm">
              <code>nvm use</code> 后当前 Tauri 进程内检测可能滞后；请<strong>新开终端</strong>运行 <code>node -v</code>{" "}
              验证，再点击「重新检测」。
            </AlertDescription>
          </Alert>
        </div>
      </DataTableCard>
    </div>
  );
}

function NodeContent({
  data,
  projectDir,
  refreshing,
  switchingVersion,
  onPickProjectDir,
  onClearProjectDir,
  onRefresh,
  onNvmSwitch,
}: {
  data: NodeEcosystemDto;
  projectDir: string | null;
  refreshing: boolean;
  switchingVersion: string | null;
  onPickProjectDir: () => void;
  onClearProjectDir: () => void;
  onRefresh: () => void;
  onNvmSwitch: (version: string) => void;
}) {
  const nodeTool = toolByName(data.tools, "node");
  const nvmWarnings = data.warnings.filter((w) => /nvm/i.test(w));
  const generalWarnings = data.warnings.filter((w) => !/nvm/i.test(w));
  const nvm = data.nvm ?? {
    detected: false,
    manager: "none",
    home: null,
    symlink: null,
    current: null,
    versions: [],
    node_from_nvm: false,
  };

  return (
    <div className="relative" aria-live="polite">
      <LoadingOverlay show={refreshing} label="刷新中…" />

      <Tabs defaultValue="registry" className="space-y-4">
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList className="inline-flex h-auto w-max min-w-full sm:min-w-0">
            <TabsTrigger value="registry" className="gap-1.5">
              <Package className="h-4 w-4 shrink-0" />
              Registry 溯源
            </TabsTrigger>
            <TabsTrigger value="nvm" className="gap-1.5">
              <GitBranch className="h-4 w-4 shrink-0" />
              nvm
            </TabsTrigger>
            <TabsTrigger value="advanced" className="gap-1.5">
              <Settings2 className="h-4 w-4 shrink-0" />
              高级
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="registry" className="mt-0 space-y-4">
          <ToolchainWarningsAlert warnings={generalWarnings} />

          <DataTableCard
            title="项目目录（.npmrc 溯源）"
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
              Registry 优先级：用户环境变量 → ~/.npmrc → 项目 .npmrc → npm config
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
            <ToolchainRegistryLayersTable
              layers={data.registry_layers}
              effectiveLabel="有效 registry"
              effectiveValue={data.effective_registry}
              effectiveEmpty="未设置 / 使用默认"
            />
          </DataTableCard>
        </TabsContent>

        <TabsContent value="nvm" className="mt-0">
          <NvmPanel
            nvm={nvm}
            nodeTool={nodeTool}
            nvmWarnings={nvmWarnings}
            switchingVersion={switchingVersion}
            onSwitch={onNvmSwitch}
          />
        </TabsContent>

        <TabsContent value="advanced" className="mt-0 space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <DataTableCard title="npm 全局 prefix">
              <code className="text-muted-foreground block font-mono text-xs break-all">
                {data.global_prefix?.trim() || "未检测到"}
              </code>
            </DataTableCard>
            <DataTableCard title="pnpm store">
              <code className="text-muted-foreground block font-mono text-xs break-all">
                {data.pnpm_store?.trim() || "未安装 pnpm 或无法读取"}
              </code>
            </DataTableCard>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function NodePage() {
  const { showConfirm, showAlert } = useModals();
  const nvmUse = useNvmUseMutation();
  const [projectDir, setProjectDir] = useState<string | null>(() => readStoredProjectDir());
  const [switchingVersion, setSwitchingVersion] = useState<string | null>(null);
  const { data, isLoading, isFetching, error, refetch } = useNodeEcosystemQuery(projectDir);

  const refreshing = isFetching && !isLoading;

  const persistProjectDir = useCallback((dir: string | null) => {
    setProjectDir(dir);
    try {
      if (dir) localStorage.setItem(NODE_PROJECT_DIR_KEY, dir);
      else localStorage.removeItem(NODE_PROJECT_DIR_KEY);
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

  const handleNvmSwitch = useCallback(
    async (version: string) => {
      const ok = await showConfirm("切换 Node 版本", `将执行白名单命令：\n\nnvm use ${version}\n\n是否继续？`, {
        confirmText: "切换",
      });
      if (!ok) return;
      setSwitchingVersion(version);
      try {
        const token = await getInstallConfirmToken(`nvm-use-${version}`);
        const res = await nvmUse.mutateAsync({ version, confirmToken: token });
        await showAlert(res.success ? "切换完成" : "切换结果", res.message);
        await refetch();
      } catch (err) {
        await showAlert("切换失败", String(err));
      } finally {
        setSwitchingVersion(null);
      }
    },
    [showConfirm, showAlert, nvmUse, refetch],
  );

  if (isLoading) {
    return <CardsPageSkeleton count={3} />;
  }

  if (error) {
    return (
      <>
        <ToolPageHead kicker="Node" title="Node 生态" />
        <QueryErrorState title="检测失败" error={error} onRetry={() => void handleRefresh()} />
      </>
    );
  }

  return (
    <>
      <ToolPageHead
        kicker="Node"
        title="Node 生态"
        note="Registry 优先级：用户环境变量 → ~/.npmrc → 项目 .npmrc → npm config；nvm use 后请新开终端验证"
      />
      <NodeContent
        data={data!}
        projectDir={projectDir}
        refreshing={refreshing}
        switchingVersion={switchingVersion}
        onPickProjectDir={() => void handlePickProjectDir()}
        onClearProjectDir={handleClearProjectDir}
        onRefresh={() => void handleRefresh()}
        onNvmSwitch={(version) => void handleNvmSwitch(version)}
      />
    </>
  );
}
