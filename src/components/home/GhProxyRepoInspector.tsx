import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  GitPullRequestArrow,
  Package,
  RefreshCw,
  Search,
  Terminal,
} from "@/components/ui/fluent-icons";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { GitHubMarkdownView } from "@/components/home/GitHubMarkdownView";
import { formatError } from "@/lib/feedback";
import { renderGitHubMarkdown } from "@/lib/github-markdown";
import {
  buildAcceleratedRawUrl,
  buildAcceleratedUrl,
  buildBranchArchiveLinks,
  buildBranchGitCloneCommand,
  buildGithubBlobUrl,
  buildGithubRepoUrl,
  buildTagSourceUrls,
  detectReadmeLanguageTag,
  formatByteSize,
  formatDownloadCount,
  formatPublishedDate,
  GH_PROXY_NODES,
  type GhProxyRepoTarget,
} from "@/lib/gh-proxy";
import { inspectGithubReadme, inspectGithubRepo } from "@/lib/gh-proxy-api";

interface GhProxyRepoInspectorProps {
  target: GhProxyRepoTarget;
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
  onOpenUrl: (url: string) => void;
  onSwitchToGitClone: (repoUrl: string) => void;
  headerActions?: React.ReactNode;
}

interface NodeDownloadRowProps {
  prefix: string;
  targetUrl: string;
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
  onOpenUrl: (url: string) => void;
}

function NodeDownloadRow({ prefix, targetUrl, copiedId, onCopy, onOpenUrl }: NodeDownloadRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {GH_PROXY_NODES.map((node) => {
        const acceleratedUrl = buildAcceleratedUrl(node.domain, targetUrl);
        const copyKey = `${prefix}-${node.id}`;
        const copied = copiedId === copyKey;
        return (
          <div key={node.id} className="inline-flex items-center gap-1">
            <Button
              type="button"
              variant={node.recommended ? "default" : "outline"}
              size="sm"
              onClick={() => onOpenUrl(acceleratedUrl)}
              title={`通过 ${node.name}（${node.domain}）下载`}
            >
              <Download className="h-3.5 w-3.5" />
              {node.name}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8"
              aria-label={`复制 ${node.name} 下载链接`}
              onClick={() => onCopy(acceleratedUrl, copyKey)}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

export function GhProxyRepoInspector({
  target,
  copiedId,
  onCopy,
  onOpenUrl,
  onSwitchToGitClone,
  headerActions,
}: GhProxyRepoInspectorProps) {
  const [userTab, setUserTab] = useState<string | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null);
  const [branchFilter, setBranchFilter] = useState("");
  const [customBranches, setCustomBranches] = useState<string[]>([]);
  const [showAllReleases, setShowAllReleases] = useState(false);
  const [expandedAssets, setExpandedAssets] = useState<Record<number, boolean>>({});
  const [expandedChangelogs, setExpandedChangelogs] = useState<Record<number, boolean>>({});
  const [selectedReadmePath, setSelectedReadmePath] = useState<string | null>(null);
  const [readmeProxyDomain, setReadmeProxyDomain] = useState<string>(GH_PROXY_NODES[0].domain);
  const [readmeViewMode, setReadmeViewMode] = useState<"preview" | "source">("preview");

  const repoQuery = useQuery({
    queryKey: ["gh-proxy", "repo", target.owner, target.repo, target.tag ?? "", Boolean(target.isLatest)],
    queryFn: ({ signal }) => inspectGithubRepo(target, { signal }),
    staleTime: 2 * 60_000,
    retry: false,
  });

  const data = repoQuery.data;
  const repoUrl = buildGithubRepoUrl(target);
  const gitCloneRepoUrl = `https://github.com/${target.owner}/${target.repo}.git`;
  const allBranches = [
    ...(data?.branches ?? []),
    ...customBranches.filter((name) => !(data?.branches ?? []).includes(name)),
  ];
  const defaultBranch = data?.defaultBranch ?? null;
  const activeBranch = selectedBranch ?? defaultBranch ?? allBranches[0] ?? null;
  const activeTab =
    userTab ?? (data?.repoExists && data.releasesLoaded && data.releases.length === 0 ? "branches" : "releases");

  const readmeQuery = useQuery({
    queryKey: [
      "gh-proxy",
      "readme",
      target.owner,
      target.repo,
      activeBranch ?? "",
      selectedReadmePath ?? "",
      readmeProxyDomain,
    ],
    queryFn: ({ signal }) =>
      inspectGithubReadme(
        {
          owner: target.owner,
          repo: target.repo,
          branch: activeBranch,
          path: selectedReadmePath,
          proxyDomain: readmeProxyDomain,
        },
        { signal },
      ),
    enabled: activeTab === "readme" && Boolean(data?.repoExists),
    staleTime: 2 * 60_000,
    retry: false,
  });

  const normalizedFilter = branchFilter.trim();
  const filteredBranches = normalizedFilter
    ? allBranches.filter((name) => name.toLowerCase().includes(normalizedFilter.toLowerCase()))
    : allBranches;
  const exactBranchMatch = normalizedFilter
    ? allBranches.some((name) => name.toLowerCase() === normalizedFilter.toLowerCase())
    : true;

  const selectBranch = (branchName: string) => {
    const trimmed = branchName.trim();
    if (!trimmed) return;
    if (!allBranches.includes(trimmed)) {
      setCustomBranches((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    }
    setSelectedBranch(trimmed);
    setSelectedReadmePath(null);
  };

  const archiveLinks = buildBranchArchiveLinks(target.owner, target.repo, activeBranch);
  const recommendedNode = GH_PROXY_NODES.find((node) => node.recommended) ?? GH_PROXY_NODES[0];
  const branchCloneCommand = buildBranchGitCloneCommand(
    recommendedNode.domain,
    target.owner,
    target.repo,
    activeBranch,
    defaultBranch,
  );
  const branchCloneKey = `branch-clone-${activeBranch ?? "HEAD"}`;

  const readmeFiles = readmeQuery.data?.files ?? [];
  const activeReadmePath = readmeQuery.data?.selectedPath ?? selectedReadmePath ?? readmeFiles[0] ?? null;
  const readmeRawUrl = activeReadmePath
    ? buildAcceleratedRawUrl(target.owner, target.repo, activeBranch, activeReadmePath, readmeProxyDomain)
    : "";
  const readmeBlobUrl = activeReadmePath
    ? buildGithubBlobUrl(target.owner, target.repo, activeBranch, activeReadmePath)
    : repoUrl;
  const readmeRawCopyKey = `readme-raw-${activeBranch ?? "HEAD"}-${activeReadmePath ?? ""}-${readmeProxyDomain}`;
  const renderedReadme =
    readmeQuery.data && activeReadmePath && readmeViewMode === "preview"
      ? renderGitHubMarkdown(readmeQuery.data.content, {
          owner: target.owner,
          repo: target.repo,
          ref: activeBranch ?? defaultBranch ?? "HEAD",
          readmePath: activeReadmePath,
          proxyDomain: readmeProxyDomain,
          knownReadmes: readmeFiles,
        })
      : null;

  const visibleReleases = data ? (showAllReleases ? data.releases : data.releases.slice(0, 3)) : [];
  const repoLabel = `${target.owner}/${target.repo}${target.tag ? ` @ ${target.tag}` : target.isLatest ? " @ latest" : ""}`;

  return (
    <div className="bg-muted/20 space-y-3 rounded-lg border p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Package className="text-muted-foreground h-4 w-4 shrink-0" />
          <h3 className="text-sm font-semibold">仓库 Releases / 分支源码 / README</h3>
          <span className="text-muted-foreground font-mono text-xs break-all">{repoLabel}</span>
          {data && data.releases.length > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              {data.releases.length} 个版本
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {headerActions}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={repoQuery.isFetching}
            onClick={() => void repoQuery.refetch()}
          >
            {repoQuery.isFetching ? <Spinner size="sm" /> : <RefreshCw className="h-3.5 w-3.5" />}
            重新加载
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenUrl(repoUrl)}>
            <ExternalLink className="h-3.5 w-3.5" />
            GitHub
          </Button>
        </div>
      </div>

      {repoQuery.isPending && (
        <div className="text-muted-foreground flex items-center gap-2 py-4 text-sm">
          <Spinner size="sm" />
          正在通过加速节点解析仓库信息与 Releases…
        </div>
      )}

      {repoQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>解析仓库失败：{formatError(repoQuery.error)}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void repoQuery.refetch()}>
                <RefreshCw className="h-3.5 w-3.5" />
                重试
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenUrl(repoUrl)}>
                <ExternalLink className="h-3.5 w-3.5" />
                前往 GitHub
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {!repoQuery.isPending &&
        !repoQuery.isError &&
        data?.errorMessage &&
        (!data.repoExists || activeTab === "releases") && (
          <Alert variant="destructive">
            <AlertDescription className="space-y-2">
              <p>{data.errorMessage}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => void repoQuery.refetch()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新加载
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => onOpenUrl(repoUrl)}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  前往 GitHub 检查
                </Button>
                {data.repoExists && (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={() => setUserTab("branches")}>
                      <GitPullRequestArrow className="h-3.5 w-3.5" />
                      分支源码
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setUserTab("readme")}>
                      <FileText className="h-3.5 w-3.5" />
                      README 文档
                    </Button>
                  </>
                )}
              </div>
            </AlertDescription>
          </Alert>
        )}

      {!repoQuery.isPending && !repoQuery.isError && data?.repoExists && (
        <Tabs value={activeTab} onValueChange={setUserTab}>
          <TabsList>
            <TabsTrigger value="releases" className="gap-1.5">
              <Package className="h-3.5 w-3.5" />
              Releases 版本
              <Badge variant="secondary" className="px-1.5 py-0 text-xs tabular-nums">
                {data.releases.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="branches" className="gap-1.5">
              <GitPullRequestArrow className="h-3.5 w-3.5" />
              分支源码
              {allBranches.length > 0 && (
                <Badge variant="secondary" className="px-1.5 py-0 text-xs tabular-nums">
                  {allBranches.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="readme" className="gap-1.5">
              <FileText className="h-3.5 w-3.5" />
              README 文档
              {readmeFiles.length > 0 && (
                <Badge variant="secondary" className="px-1.5 py-0 text-xs tabular-nums">
                  {readmeFiles.length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="releases" className="space-y-3">
            {!data.errorMessage && data.releasesLoaded && data.releases.length === 0 && (
              <div className="bg-card space-y-2 rounded-md border p-4 text-center text-sm">
                <p className="font-medium">未检测到该仓库发布过 Release 版本</p>
                <p className="text-muted-foreground text-xs">可切换到分支源码下载归档包，或查看 README 文档。</p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  <Button type="button" size="sm" onClick={() => setUserTab("branches")}>
                    <GitPullRequestArrow className="h-3.5 w-3.5" />
                    前往分支源码
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setUserTab("readme")}>
                    <FileText className="h-3.5 w-3.5" />
                    查看 README 文档
                  </Button>
                </div>
              </div>
            )}

            {data.releases.length > 0 && (
              <div className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
                {visibleReleases.map((release, index) => {
                  const isLatestRelease =
                    (!target.tag || Boolean(target.isLatest)) && index === 0 && !release.prerelease;
                  const changelogOpen = Boolean(expandedChangelogs[release.id]);
                  const assetsExpanded = Boolean(expandedAssets[release.id]);
                  const sortedAssets = [...release.assets].sort((a, b) => b.downloadCount - a.downloadCount);
                  const hasExtraAssets = sortedAssets.length > 5;
                  const visibleAssets = hasExtraAssets && !assetsExpanded ? sortedAssets.slice(0, 5) : sortedAssets;
                  const tagSources = buildTagSourceUrls(target.owner, target.repo, release.tagName);

                  return (
                    <div key={`${release.id}-${release.tagName}`} className="bg-card space-y-3 rounded-md border p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Badge variant="outline" className="font-mono">
                            {release.tagName}
                          </Badge>
                          <span className="text-sm font-semibold break-words">{release.name}</span>
                          {isLatestRelease && <Badge variant="success">最新版本</Badge>}
                          {release.prerelease && <Badge variant="warning">预发布</Badge>}
                        </div>
                        {release.publishedAt && (
                          <span className="text-muted-foreground font-mono text-xs tabular-nums">
                            {formatPublishedDate(release.publishedAt)}
                          </span>
                        )}
                      </div>

                      {release.body && (
                        <Collapsible
                          open={changelogOpen}
                          onOpenChange={(open) => setExpandedChangelogs((prev) => ({ ...prev, [release.id]: open }))}
                        >
                          <CollapsibleTrigger asChild>
                            <Button type="button" variant="outline" size="sm">
                              {changelogOpen ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                              {changelogOpen ? "收起更新日志" : "查看更新日志"}
                            </Button>
                          </CollapsibleTrigger>
                          <CollapsibleContent className="mt-2">
                            {changelogOpen && (
                              <div className="bg-muted/30 max-h-72 overflow-auto rounded-md border p-3.5">
                                <GitHubMarkdownView
                                  rendered={renderGitHubMarkdown(
                                    release.body,
                                    {
                                      owner: target.owner,
                                      repo: target.repo,
                                      ref: release.tagName || defaultBranch || "HEAD",
                                      readmePath: "",
                                      proxyDomain: readmeProxyDomain,
                                    },
                                    { softBreaksAsBr: true },
                                  )}
                                  onOpenUrl={onOpenUrl}
                                />
                              </div>
                            )}
                          </CollapsibleContent>
                        </Collapsible>
                      )}

                      {sortedAssets.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-muted-foreground font-medium">
                              安装包文件（{sortedAssets.length} 个{hasExtraAssets ? "，默认按下载量展示前 5 个" : ""}）
                            </span>
                            {hasExtraAssets && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setExpandedAssets((prev) => ({ ...prev, [release.id]: !prev[release.id] }))
                                }
                              >
                                {assetsExpanded ? "收起" : `展开全部（${sortedAssets.length}）`}
                              </Button>
                            )}
                          </div>
                          {visibleAssets.map((asset) => (
                            <div key={asset.name} className="bg-muted/25 space-y-2 rounded-md border p-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="min-w-0 font-mono font-medium break-all">{asset.name}</span>
                                <span className="text-muted-foreground shrink-0 font-mono tabular-nums">
                                  {asset.size > 0 ? formatByteSize(asset.size) : ""}
                                  {asset.size > 0 && asset.downloadCount > 0 ? " · " : ""}
                                  {asset.downloadCount > 0 ? `${formatDownloadCount(asset.downloadCount)} 次下载` : ""}
                                </span>
                              </div>
                              <NodeDownloadRow
                                prefix={`asset-${release.id}-${asset.name}`}
                                targetUrl={asset.browserDownloadUrl}
                                copiedId={copiedId}
                                onCopy={onCopy}
                                onOpenUrl={onOpenUrl}
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="bg-muted/25 space-y-2.5 rounded-md border p-2.5">
                        <p className="text-muted-foreground text-xs font-medium">源码包下载（Source Code）</p>
                        <div className="space-y-1.5">
                          <p className="font-mono text-xs font-medium">Source code (zip)</p>
                          <NodeDownloadRow
                            prefix={`src-zip-${release.id}`}
                            targetUrl={tagSources.zipUrl}
                            copiedId={copiedId}
                            onCopy={onCopy}
                            onOpenUrl={onOpenUrl}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <p className="font-mono text-xs font-medium">Source code (tar.gz)</p>
                          <NodeDownloadRow
                            prefix={`src-tar-${release.id}`}
                            targetUrl={tagSources.tarUrl}
                            copiedId={copiedId}
                            onCopy={onCopy}
                            onOpenUrl={onOpenUrl}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}

                {data.releases.length > 3 && (
                  <div className="flex justify-center pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowAllReleases((prev) => !prev)}
                    >
                      {showAllReleases ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      {showAllReleases ? "收起历史版本" : `查看更多历史版本（${data.releases.length}）`}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          <TabsContent value="branches" className="space-y-3">
            <div className="bg-card space-y-3 rounded-md border p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">分支源码包</span>
                  <Badge variant="outline" className="font-mono">
                    {activeBranch && defaultBranch && activeBranch === defaultBranch
                      ? `默认分支：${activeBranch}`
                      : `当前分支：${activeBranch ?? "HEAD"}`}
                  </Badge>
                  {allBranches.length > 1 && (
                    <span className="text-muted-foreground text-xs tabular-nums">共 {allBranches.length} 个分支</span>
                  )}
                </div>
                {defaultBranch && activeBranch && activeBranch !== defaultBranch && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => selectBranch(defaultBranch)}>
                    回到默认分支（{defaultBranch}）
                  </Button>
                )}
              </div>

              {allBranches.length > 1 && allBranches.length <= 8 && (
                <div className="flex flex-wrap items-center gap-2">
                  {allBranches.map((branchName) => (
                    <Button
                      key={branchName}
                      type="button"
                      size="sm"
                      variant={activeBranch === branchName ? "default" : "outline"}
                      className="font-mono"
                      onClick={() => selectBranch(branchName)}
                    >
                      {branchName}
                      {defaultBranch === branchName ? "（默认）" : ""}
                    </Button>
                  ))}
                </div>
              )}

              {allBranches.length > 8 && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-44 flex-1">
                    <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2" />
                    <Input
                      aria-label="筛选分支名"
                      className="pl-8 font-mono text-xs"
                      value={branchFilter}
                      placeholder="搜索或输入分支名…"
                      onChange={(event) => setBranchFilter(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing && normalizedFilter) {
                          event.preventDefault();
                          selectBranch(filteredBranches[0] ?? normalizedFilter);
                        }
                      }}
                    />
                  </div>
                  <div className="min-w-48">
                    <Select value={activeBranch ?? ""} onValueChange={selectBranch}>
                      <SelectTrigger aria-label="选择下载分支" className="font-mono text-xs">
                        <SelectValue placeholder="选择分支" />
                      </SelectTrigger>
                      <SelectContent>
                        {filteredBranches.map((branchName) => (
                          <SelectItem key={branchName} value={branchName} className="font-mono text-xs">
                            {branchName}
                            {defaultBranch === branchName ? "（默认）" : ""}
                          </SelectItem>
                        ))}
                        {activeBranch && !filteredBranches.includes(activeBranch) && (
                          <SelectItem value={activeBranch} className="font-mono text-xs">
                            {activeBranch}
                          </SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  {normalizedFilter && !exactBranchMatch && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        selectBranch(normalizedFilter);
                        setBranchFilter("");
                      }}
                    >
                      使用分支：{normalizedFilter}
                    </Button>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <div className="space-y-1.5">
                  <p className="font-mono text-xs font-medium">{archiveLinks.zipName}</p>
                  <NodeDownloadRow
                    prefix={`branch-zip-${activeBranch ?? "HEAD"}`}
                    targetUrl={archiveLinks.zipUrl}
                    copiedId={copiedId}
                    onCopy={onCopy}
                    onOpenUrl={onOpenUrl}
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="font-mono text-xs font-medium">{archiveLinks.tarName}</p>
                  <NodeDownloadRow
                    prefix={`branch-tar-${activeBranch ?? "HEAD"}`}
                    targetUrl={archiveLinks.tarUrl}
                    copiedId={copiedId}
                    onCopy={onCopy}
                    onOpenUrl={onOpenUrl}
                  />
                </div>
              </div>
            </div>

            <div className="bg-card space-y-2.5 rounded-md border p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Terminal className="text-muted-foreground h-4 w-4" />
                  <span className="text-sm font-medium">Git 加速克隆</span>
                  <Badge variant="secondary">{recommendedNode.name}</Badge>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => onSwitchToGitClone(gitCloneRepoUrl)}>
                  全部节点
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="bg-muted/40 min-w-0 flex-1 rounded-md border px-3 py-2 font-mono text-xs break-all select-all">
                  {branchCloneCommand}
                </code>
                <Button
                  type="button"
                  variant={copiedId === branchCloneKey ? "default" : "outline"}
                  size="sm"
                  onClick={() => onCopy(branchCloneCommand, branchCloneKey)}
                >
                  {copiedId === branchCloneKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  复制指令
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="readme" className="space-y-3">
            <div className="bg-card space-y-3 rounded-md border p-3.5">
              {readmeFiles.length > 1 && readmeFiles.length <= 6 && (
                <div className="flex flex-wrap items-center gap-2">
                  {readmeFiles.map((filePath) => {
                    const langTag = detectReadmeLanguageTag(filePath);
                    return (
                      <Button
                        key={filePath}
                        type="button"
                        size="sm"
                        variant={activeReadmePath === filePath ? "default" : "outline"}
                        className="font-mono"
                        onClick={() => setSelectedReadmePath(filePath)}
                      >
                        {filePath}
                        {langTag ? `（${langTag}）` : ""}
                      </Button>
                    );
                  })}
                </div>
              )}

              {readmeFiles.length > 6 && (
                <div className="max-w-sm">
                  <Select value={activeReadmePath ?? ""} onValueChange={setSelectedReadmePath}>
                    <SelectTrigger aria-label="选择 README 文件" className="font-mono text-xs">
                      <SelectValue placeholder="选择 README 文件" />
                    </SelectTrigger>
                    <SelectContent>
                      {readmeFiles.map((filePath) => {
                        const langTag = detectReadmeLanguageTag(filePath);
                        return (
                          <SelectItem key={filePath} value={filePath} className="font-mono text-xs">
                            {filePath}
                            {langTag ? `（${langTag}）` : ""}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ToggleGroup
                    type="single"
                    size="sm"
                    value={readmeViewMode}
                    aria-label="README 显示模式"
                    onValueChange={(next) => {
                      if (next === "preview" || next === "source") {
                        setReadmeViewMode(next);
                      }
                    }}
                  >
                    <ToggleGroupItem value="preview">预览</ToggleGroupItem>
                    <ToggleGroupItem value="source">源码</ToggleGroupItem>
                  </ToggleGroup>
                  <span className="text-muted-foreground text-xs">加速节点</span>
                  <div className="min-w-52">
                    <Select value={readmeProxyDomain} onValueChange={setReadmeProxyDomain}>
                      <SelectTrigger aria-label="选择 README 加速节点" className="text-xs">
                        <SelectValue placeholder="选择加速节点" />
                      </SelectTrigger>
                      <SelectContent>
                        {GH_PROXY_NODES.map((node) => (
                          <SelectItem key={node.id} value={node.domain} className="text-xs">
                            {node.name}（{node.domain}）
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {renderedReadme && renderedReadme.acceleratedImageCount > 0 && (
                    <Badge variant="secondary" className="tabular-nums">
                      已加速 {renderedReadme.acceleratedImageCount} 张图片
                    </Badge>
                  )}
                </div>
                {activeReadmePath && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant={copiedId === readmeRawCopyKey ? "default" : "outline"}
                      size="sm"
                      onClick={() => onCopy(readmeRawUrl, readmeRawCopyKey)}
                    >
                      {copiedId === readmeRawCopyKey ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制加速 Raw 链接
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => onOpenUrl(readmeBlobUrl)}>
                      <ExternalLink className="h-3.5 w-3.5" />在 GitHub 查看
                    </Button>
                  </div>
                )}
              </div>
            </div>

            {readmeQuery.isPending && (
              <div className="text-muted-foreground flex items-center gap-2 py-4 text-sm">
                <Spinner size="sm" />
                正在加载 README 文档…
              </div>
            )}

            {readmeQuery.isError && (
              <Alert variant="destructive">
                <AlertDescription className="space-y-2">
                  <p>{formatError(readmeQuery.error)}</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => void readmeQuery.refetch()}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    重试
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {!readmeQuery.isPending && !readmeQuery.isError && readmeFiles.length === 0 && (
              <div className="text-muted-foreground bg-card rounded-md border p-4 text-center text-sm">
                该分支下未检测到 README 文件
              </div>
            )}

            {!readmeQuery.isPending && !readmeQuery.isError && readmeQuery.data && readmeFiles.length > 0 && (
              <div className="space-y-2">
                {readmeQuery.data.truncated && (
                  <Alert>
                    <AlertDescription>
                      README 内容超过 256 KiB，已截断预览；可点击「复制加速 Raw 链接」或「在 GitHub 查看」获取完整内容。
                    </AlertDescription>
                  </Alert>
                )}
                {renderedReadme ? (
                  <div className="bg-card max-h-[34rem] overflow-auto rounded-md border p-4">
                    <GitHubMarkdownView
                      rendered={renderedReadme}
                      onOpenUrl={onOpenUrl}
                      onSelectReadme={setSelectedReadmePath}
                    />
                  </div>
                ) : (
                  <pre className="bg-card max-h-[34rem] overflow-auto rounded-md border p-3.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                    {readmeQuery.data.content}
                  </pre>
                )}
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
