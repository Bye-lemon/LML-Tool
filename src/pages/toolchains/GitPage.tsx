import { useCallback } from "react";
import { Copy, KeyRound, RefreshCw, Settings2, User } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { DataTableCard } from "@/components/layout/DataTableCard";
import {
  ToolchainPathTableCell,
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
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useGitEcosystemQuery } from "@/hooks/useToolchainQueries";
import type { GitEcosystemDto } from "@/types/toolchain";

async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}

function GitContent({
  data,
  refreshing,
  onRefresh,
  onCopy,
}: {
  data: GitEcosystemDto;
  refreshing: boolean;
  onRefresh: () => void;
  onCopy: (text: string, label: string) => void;
}) {
  return (
    <div className="relative" aria-live="polite">
      <LoadingOverlay show={refreshing} label="刷新中…" />

      <Tabs defaultValue="identity" className="space-y-4">
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList className="inline-flex h-auto w-max min-w-full sm:min-w-0">
            <TabsTrigger value="identity" className="gap-1.5">
              <User className="h-4 w-4 shrink-0" />
              身份
            </TabsTrigger>
            <TabsTrigger value="ssh" className="gap-1.5">
              <KeyRound className="h-4 w-4 shrink-0" />
              SSH
            </TabsTrigger>
            <TabsTrigger value="advanced" className="gap-1.5">
              <Settings2 className="h-4 w-4 shrink-0" />
              高级
            </TabsTrigger>
          </TabsList>
        </div>

        <ToolchainWarningsAlert warnings={data.warnings} />

        <div className="flex justify-end">
          <Button type="button" variant="outline" size="sm" disabled={refreshing} onClick={onRefresh}>
            {refreshing ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
            重新检测
          </Button>
        </div>

        <TabsContent value="identity" className="mt-0 space-y-4">
          <DataTableCard title="全局 Git 身份">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground text-xs">user.name</span>
                  <code className="mt-1 block font-mono text-sm">{data.identity.name?.trim() || "未设置"}</code>
                </div>
                <div>
                  <span className="text-muted-foreground text-xs">user.email</span>
                  <code className="mt-1 block font-mono text-sm">{data.identity.email?.trim() || "未设置"}</code>
                </div>
              </div>

              <Alert>
                <AlertDescription className="text-sm">
                  本页只读展示，不会修改 Git 配置。若需设置身份，请在终端执行：
                  <code className="mt-2 block font-mono text-xs">
                    git config --global user.name &quot;Your Name&quot;
                    <br />
                    git config --global user.email &quot;you@example.com&quot;
                  </code>
                </AlertDescription>
              </Alert>
            </div>
          </DataTableCard>
        </TabsContent>

        <TabsContent value="ssh" className="mt-0 space-y-4">
          <DataTableCard title="SSH 公钥" flush>
            {data.ssh_public_keys.length === 0 ? (
              <ToolchainEmptyState message="未检测到公钥文件（id_ed25519.pub / id_rsa.pub）。本页不会读取或展示私钥内容。" />
            ) : (
              <ToolchainTable>
                <TableHeader>
                  <ToolchainTableHeaderRow>
                    <ToolchainTableHead align="left" className="w-32">
                      文件名
                    </ToolchainTableHead>
                    <ToolchainTableHead align="left">路径</ToolchainTableHead>
                    <ToolchainTableHead align="right" className="w-48">
                      操作
                    </ToolchainTableHead>
                  </ToolchainTableHeaderRow>
                </TableHeader>
                <TableBody>
                  {data.ssh_public_keys.map((key, index) => (
                    <ToolchainTableRow key={key.path} staggerIndex={index}>
                      <ToolchainTableCell align="left" className="font-mono text-xs">
                        {key.filename}
                      </ToolchainTableCell>
                      <ToolchainPathTableCell value={key.path} className="max-w-0 min-w-0" />
                      <ToolchainTableCell align="right">
                        <div className="flex flex-wrap justify-end gap-1">
                          {key.public_key_content?.trim() ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => onCopy(key.public_key_content!.trim(), `${key.filename} 公钥`)}
                            >
                              <Copy className="h-4 w-4" />
                              复制公钥
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => onCopy(key.path, key.filename)}
                          >
                            <Copy className="h-4 w-4" />
                            复制路径
                          </Button>
                        </div>
                      </ToolchainTableCell>
                    </ToolchainTableRow>
                  ))}
                </TableBody>
              </ToolchainTable>
            )}
          </DataTableCard>

          <Alert>
            <AlertDescription className="text-sm">
              列出 <code>~/.ssh/*.pub</code> 公钥；若后端可读则支持一键复制公钥内容，不会读取私钥。
            </AlertDescription>
          </Alert>
        </TabsContent>

        <TabsContent value="advanced" className="mt-0 space-y-4">
          <DataTableCard title="其他全局配置（只读）" flush>
            {data.config_snippets.length === 0 ? (
              <ToolchainEmptyState message="未读取到 core.autocrlf / init.defaultBranch 等配置" />
            ) : (
              <ToolchainTable>
                <TableHeader>
                  <ToolchainTableHeaderRow>
                    <ToolchainTableHead align="left">配置项</ToolchainTableHead>
                    <ToolchainTableHead>说明</ToolchainTableHead>
                    <ToolchainTableHead align="left">值</ToolchainTableHead>
                  </ToolchainTableHeaderRow>
                </TableHeader>
                <TableBody>
                  {data.config_snippets.map((snippet, index) => (
                    <ToolchainTableRow key={snippet.key} staggerIndex={index}>
                      <ToolchainTableCell align="left" className="font-mono text-xs">
                        {snippet.key}
                      </ToolchainTableCell>
                      <ToolchainTableCell className="text-sm">{snippet.label}</ToolchainTableCell>
                      <ToolchainTableCell align="left" className="font-mono text-xs">
                        {snippet.value}
                      </ToolchainTableCell>
                    </ToolchainTableRow>
                  ))}
                </TableBody>
              </ToolchainTable>
            )}
          </DataTableCard>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function GitPage() {
  const { showAlert } = useModals();
  const { data, isLoading, isFetching, error, refetch } = useGitEcosystemQuery();

  const refreshing = isFetching && !isLoading;

  const handleRefresh = useCallback(async () => {
    try {
      await refetch();
    } catch (e) {
      await showAlert("刷新失败", String(e));
    }
  }, [refetch, showAlert]);

  const handleCopy = useCallback(
    async (text: string, label: string) => {
      try {
        await copyText(text);
        const isPath = text.includes("\\") || text.includes("/");
        await showAlert("已复制", isPath ? `${label} 路径已复制到剪贴板` : `${label} 已复制到剪贴板`);
      } catch (e) {
        await showAlert("复制失败", String(e));
      }
    },
    [showAlert],
  );

  if (isLoading) {
    return <CardsPageSkeleton count={3} />;
  }

  if (error) {
    return (
      <>
        <ToolPageHead kicker="Git" title="Git 工具链" />
        <QueryErrorState title="检测失败" error={error} onRetry={() => void handleRefresh()} />
      </>
    );
  }

  return (
    <>
      <ToolPageHead
        kicker="Git"
        title="Git 工具链"
        note="只读检测 git/gh 版本、全局身份与 SSH 公钥路径；不会修改配置或读取私钥"
      />
      <GitContent
        data={data!}
        refreshing={refreshing}
        onRefresh={() => void handleRefresh()}
        onCopy={(text, label) => void handleCopy(text, label)}
      />
    </>
  );
}
