import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, ExternalLink, Globe2, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useToolTab } from "@/hooks/useToolTab";
import { ToolConfigContent } from "./ToolConfigPage";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { TabsPageSkeleton, NavMirrorSkeleton } from "@/components/layout/PageSkeletons";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { VirtualScrollList, type VirtualScrollListHandle } from "@/components/layout/VirtualScrollList";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatError, notifyOperationError } from "@/lib/feedback";
import { openUrl } from "@/lib/tauri-commands";
import {
  assignWebstackMirrorSyncInterval,
  clearWebstackMirrorSyncTimer,
  scheduleMirrorLogoHydration,
  setRefreshWebstackMirrorView,
} from "@/app/webstack";
import { useSyncWebstackMutation } from "@/hooks/useMutations";
import { useGeneralSettingsQuery, useNavLinksQuery, useWebstackCacheQuery } from "@/hooks/useQueries";
import type { NavGroupDto, WebstackMirrorPayloadDto, WebstackMirrorSectionDto } from "@/types/nav";

interface MirrorTocEntry {
  id: string;
  sub: string;
}

interface MirrorTocGroup {
  heading: string;
  entries: MirrorTocEntry[];
  showL2: boolean;
}

function buildMirrorTocGroups(sections: WebstackMirrorSectionDto[]): MirrorTocGroup[] {
  const headingsOrder: string[] = [];
  const byHeading = new Map<string, MirrorTocEntry[]>();

  sections.forEach((sec, i) => {
    const id = `nav-mirror-sec-${i}`;
    const h = sec.heading || "";
    if (!byHeading.has(h)) {
      byHeading.set(h, []);
      headingsOrder.push(h);
    }
    byHeading.get(h)!.push({ id, sub: (sec.subheading || "").trim() });
  });

  return headingsOrder.map((h) => {
    const entries = byHeading.get(h) ?? [];
    const showL2 = entries.length > 1 || (entries.length === 1 && !!entries[0].sub);
    return { heading: h, entries, showL2 };
  });
}

function LocalNavPanel({
  groups,
  groupsError,
  onRetry,
  onOpenUrl,
}: {
  groups: NavGroupDto[];
  groupsError: unknown;
  onRetry?: () => void;
  onOpenUrl: (url: string) => void;
}) {
  if (groupsError) {
    return <QueryErrorState title="加载本地导航失败" error={groupsError} onRetry={onRetry} />;
  }

  if (!groups.length) {
    return (
      <EmptyState
        icon={Bookmark}
        title="暂无本地导航"
        action={
          <Button asChild>
            <Link to="/nav/manage">配置导航链接</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <ExternalLink className="h-4 w-4" />
        点击链接将在系统默认浏览器中打开
      </p>
      <VirtualScrollList
        items={groups}
        estimateSize={132}
        scrollClassName="max-h-[65dvh] overflow-auto"
        getKey={(g) => g.name}
        renderItem={(g) => (
          <Card key={g.name} className="mb-5">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{g.name}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2 pt-0">
              {(g.links ?? []).map((link) => (
                <Tooltip key={`${g.name}-${link.url}`}>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="hover:ring-primary/30 h-auto max-w-full gap-1.5 py-1.5 hover:ring-1"
                      onClick={() => onOpenUrl(link.url)}
                    >
                      <span className="truncate">{link.label}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-xs space-y-1">
                    <p className="font-medium">{link.label}</p>
                    <p className="break-all opacity-90">{link.url}</p>
                    <p className="text-[10px] opacity-75">点击在系统浏览器中打开</p>
                  </TooltipContent>
                </Tooltip>
              ))}
            </CardContent>
          </Card>
        )}
      />
    </div>
  );
}

function MirrorToc({
  groups,
  activeTarget,
  onSelect,
}: {
  groups: MirrorTocGroup[];
  activeTarget: string | null;
  onSelect: (targetId: string) => void;
}) {
  return (
    <aside
      className="sticky top-0 hidden h-[calc(100dvh-7rem)] w-52 shrink-0 self-start lg:block"
      aria-label="在线镜像目录"
    >
      <div className="bg-card sticky top-0 rounded-xl border p-3">
        <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wider uppercase">目录</p>
        <ScrollArea className="h-[min(60vh,420px)]">
          <div className="space-y-3 pr-2">
            {groups.map((group) => (
              <div key={group.heading}>
                <Button
                  variant="ghost"
                  size="bare"
                  type="button"
                  className={cn(
                    "hover:bg-muted w-full rounded-md px-2 py-1.5 text-left text-sm font-medium transition-colors",
                    activeTarget === group.entries[0]?.id && "bg-muted text-foreground",
                  )}
                  onClick={() => group.entries[0] && onSelect(group.entries[0].id)}
                >
                  {group.heading}
                </Button>
                {group.showL2 && (
                  <div className="mt-1 ml-2 space-y-0.5 border-l pl-2">
                    {group.entries.map((entry, j) => {
                      const label = entry.sub || (group.entries.length > 1 ? `条目 ${j + 1}` : group.heading);
                      return (
                        <Button
                          variant="ghost"
                          size="bare"
                          key={entry.id}
                          type="button"
                          className={cn(
                            "text-muted-foreground hover:bg-muted hover:text-foreground block w-full rounded-md px-2 py-1 text-left text-xs transition-colors",
                            activeTarget === entry.id && "bg-muted text-foreground font-medium",
                          )}
                          onClick={() => onSelect(entry.id)}
                        >
                          {label}
                        </Button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </ScrollArea>
      </div>
    </aside>
  );
}

function MirrorBody({
  payload,
  bodyRef,
  onOpenUrl,
  listRef,
}: {
  payload: WebstackMirrorPayloadDto;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  onOpenUrl: (url: string) => void;
  listRef: React.RefObject<VirtualScrollListHandle | null>;
}) {
  const hydrate = useCallback(() => {
    if (bodyRef.current) scheduleMirrorLogoHydration(bodyRef.current);
  }, [bodyRef]);
  const errBanner =
    payload.last_sync_error && (!payload.sections || payload.sections.length === 0) ? (
      <EmptyState variant="error" title="同步失败" description={payload.last_sync_error} className="mb-4 py-6" />
    ) : payload.last_sync_error ? (
      <div className="border-warning/30 bg-warning-surface text-warning mb-4 rounded-lg border px-4 py-3 text-sm">
        {payload.last_sync_error}
      </div>
    ) : null;

  if (!payload.sections?.length) {
    return (
      <div ref={bodyRef}>
        {errBanner}
        <EmptyState icon={Globe2} title="暂无镜像数据" description="点击上方同步按钮获取在线导航。" />
      </div>
    );
  }

  return (
    <div ref={bodyRef}>
      {errBanner}
      <VirtualScrollList
        items={payload.sections ?? []}
        estimateSize={280}
        scrollClassName="max-h-[65dvh] overflow-auto"
        controllerRef={listRef}
        onItemsRendered={hydrate}
        getKey={(sec, i) => `${sec.heading}-${i}`}
        renderItem={(sec, i) => (
          <section key={`${sec.heading}-${i}`} id={`nav-mirror-sec-${i}`} className="scroll-mt-4 pb-8">
            <div className="mb-4">
              <h2 className="text-lg font-semibold">{sec.heading}</h2>
              {sec.subheading ? <p className="text-muted-foreground mt-1 text-sm">{sec.subheading}</p> : null}
            </div>
            <StaggerList className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" itemClassName="min-w-0">
              {(sec.items ?? []).map((item) => (
                <Button
                  variant="ghost"
                  size="bare"
                  key={`${item.url}-${item.title}`}
                  type="button"
                  className="nav-mirror-card group bg-card interactive-card focus-windows flex w-full min-w-0 items-start gap-3 rounded-md border p-4 text-left"
                  data-url={item.url}
                  onClick={() => onOpenUrl(item.url)}
                >
                  {item.logo ? (
                    <span
                      className="nav-mirror-card-logo-wrap nav-mirror-logo-slot bg-muted flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg"
                      data-logo-url={item.logo}
                    >
                      <span className="nav-mirror-card-logo-fallback bg-muted h-6 w-6 rounded" aria-hidden="true" />
                    </span>
                  ) : (
                    <span className="nav-mirror-card-logo-wrap bg-muted flex h-10 w-10 shrink-0 items-center justify-center rounded-lg">
                      <span className="nav-mirror-card-logo-fallback bg-muted h-6 w-6 rounded" aria-hidden="true" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="nav-mirror-card-title group-hover:text-foreground line-clamp-2 block leading-snug font-medium">
                      {item.title}
                    </span>
                    {item.description ? (
                      <span className="nav-mirror-card-desc text-muted-foreground mt-1 line-clamp-2 block text-xs">
                        {item.description}
                      </span>
                    ) : null}
                  </span>
                  <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />
                </Button>
              ))}
            </StaggerList>
          </section>
        )}
      />
    </div>
  );
}

export default function NavPage() {
  const [activeTab, setActiveTab] = useToolTab("/nav", "local", { manage: "/nav/manage", sync: "/nav/sync" }, [
    "online",
  ]);
  const [activeTocTarget, setActiveTocTarget] = useState<string | null>(null);

  const mirrorMainRef = useRef<HTMLDivElement>(null);
  const mirrorListRef = useRef<VirtualScrollListHandle>(null);
  const mirrorBodyRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef(activeTab);

  const {
    data: groups = [],
    isLoading: navLoading,
    isError: navIsError,
    error: navError,
    refetch: refetchNav,
  } = useNavLinksQuery();
  const { data: generalSettings } = useGeneralSettingsQuery();
  const intervalMin =
    typeof generalSettings?.webstack_sync_interval_minutes === "number"
      ? generalSettings.webstack_sync_interval_minutes
      : 0;

  const onlineActive = activeTab === "online";
  const {
    data: mirrorPayload,
    isLoading: mirrorLoading,
    isFetching: mirrorFetching,
    isError: mirrorIsError,
    error: mirrorError,
    refetch: refetchMirror,
  } = useWebstackCacheQuery(onlineActive);

  const syncWebstack = useSyncWebstackMutation();
  const syncWebstackRef = useRef(syncWebstack);
  syncWebstackRef.current = syncWebstack;
  const syncInFlight = useRef(false);
  const startSync = useCallback(() => {
    if (syncInFlight.current || syncWebstackRef.current.isPending) return;
    syncInFlight.current = true;
    syncWebstackRef.current.mutate(undefined, {
      onSettled: () => {
        syncInFlight.current = false;
      },
    });
  }, []);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (!onlineActive || intervalMin <= 0 || !mirrorPayload || syncWebstackRef.current.isPending) return;
    const last = mirrorPayload.fetched_at_ms;
    const stale = last == null || Date.now() - last > intervalMin * 60 * 1000;
    if (stale) startSync();
  }, [onlineActive, intervalMin, mirrorPayload, startSync]);

  useEffect(() => {
    clearWebstackMirrorSyncTimer();
    setRefreshWebstackMirrorView(() => {
      void refetchMirror();
    });

    if (intervalMin <= 0) {
      return () => {
        clearWebstackMirrorSyncTimer();
        setRefreshWebstackMirrorView(null);
      };
    }

    const intervalId = window.setInterval(
      () => {
        if (activeTabRef.current === "online" && !syncWebstackRef.current.isPending) {
          startSync();
        }
      },
      intervalMin * 60 * 1000,
    );
    assignWebstackMirrorSyncInterval(intervalId);

    return () => {
      clearWebstackMirrorSyncTimer();
      setRefreshWebstackMirrorView(null);
    };
  }, [intervalMin, refetchMirror, startSync]);

  useEffect(() => {
    if (activeTab !== "online" || !mirrorPayload?.sections?.length) return;
    const root = mirrorBodyRef.current;
    if (!root) return;
    scheduleMirrorLogoHydration(root);
  }, [activeTab, mirrorPayload]);

  const handleTocSelect = useCallback((targetId: string) => {
    setActiveTocTarget(targetId);
    mirrorListRef.current?.scrollToIndex(Number(targetId.replace("nav-mirror-sec-", "")));
  }, []);

  const handleOpenUrl = useCallback(async (url: string) => {
    try {
      await openUrl(url);
    } catch (e) {
      notifyOperationError("无法打开链接", e);
    }
  }, []);

  const tocGroups = useMemo(
    () => (mirrorPayload?.sections?.length ? buildMirrorTocGroups(mirrorPayload.sections) : []),
    [mirrorPayload],
  );

  const mirrorBusy = mirrorLoading || mirrorFetching || syncWebstack.isPending;

  return (
    <PageShell className="flex min-h-0 flex-col">
      <ToolPageHead kicker="Navigation" title="网页导航" help="链接在系统默认浏览器中打开。" />

      <Tabs
        activationMode="manual"
        value={activeTab}
        onValueChange={setActiveTab}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className="mb-4 h-auto max-w-full flex-wrap justify-start self-start" aria-label="网页导航">
          <TabsTrigger value="local" className="gap-2">
            <Bookmark className="h-4 w-4" />
            本地导航
          </TabsTrigger>
          <TabsTrigger value="online" className="gap-2">
            <Globe2 className="h-4 w-4" />
            在线镜像
          </TabsTrigger>
          <TabsTrigger value="manage">链接与分组</TabsTrigger>
          <TabsTrigger value="sync">在线同步</TabsTrigger>
        </TabsList>

        <TabsContent value="local" className="mt-0 flex-1">
          {navLoading ? (
            <TabsPageSkeleton />
          ) : (
            <LocalNavPanel
              groups={groups}
              groupsError={navIsError ? navError : null}
              onRetry={() => void refetchNav()}
              onOpenUrl={handleOpenUrl}
            />
          )}
        </TabsContent>

        <TabsContent value="online" className="mt-0 min-h-0 flex-1">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={mirrorBusy} onClick={startSync}>
              <RefreshCw className="size-4" />
              {syncWebstack.isPending ? "同步中…" : syncWebstack.isError ? "重试同步" : "立即同步"}
            </Button>
            <span className="text-muted-foreground text-xs">
              {mirrorPayload?.fetched_at_ms != null
                ? `上次同步：${new Date(mirrorPayload.fetched_at_ms).toLocaleString()}`
                : "尚未同步"}
            </span>
          </div>
          <div className="flex min-h-0 gap-4">
            {tocGroups.length > 0 && (
              <MirrorToc groups={tocGroups} activeTarget={activeTocTarget} onSelect={handleTocSelect} />
            )}
            <div ref={mirrorMainRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
              {syncWebstack.isError && (
                <div
                  role="alert"
                  className="border-warning/30 bg-warning-surface text-warning mb-4 rounded-lg border px-4 py-3 text-sm"
                >
                  同步失败：{formatError(syncWebstack.error)}
                </div>
              )}
              {mirrorBusy && !mirrorPayload ? (
                <NavMirrorSkeleton />
              ) : mirrorIsError ? (
                <QueryErrorState title="加载镜像失败" error={mirrorError} onRetry={() => void refetchMirror()} />
              ) : mirrorPayload ? (
                <MirrorBody
                  payload={mirrorPayload}
                  bodyRef={mirrorBodyRef}
                  onOpenUrl={handleOpenUrl}
                  listRef={mirrorListRef}
                />
              ) : (
                <EmptyState icon={Globe2} title="暂无镜像数据" description="点击上方同步按钮获取在线导航。" />
              )}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="manage">
          <ToolConfigContent featureId="nav" />
        </TabsContent>
        <TabsContent value="sync">
          <ToolConfigContent featureId="nav-sync" />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
