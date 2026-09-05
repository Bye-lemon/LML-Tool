import { lazy, Suspense, useEffect, useMemo, useState, useTransition } from "react";
import { useOutletContext } from "react-router-dom";
import { ArrowUpRight, Pin, PinOff, Search, X } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { EmptyState } from "@/components/layout/EmptyState";
import { CardsPageSkeleton } from "@/components/layout/PageSkeletons";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TOOLS } from "@/lib/tools";
import { getVisibleNavItems } from "@/lib/nav-groups";
import {
  Home,
  Server,
  Globe,
  Terminal,
  Link2,
  FileText,
  FileCode2,
  Layers,
  Braces,
  FlaskConical,
  GitBranch,
  Wifi,
  Scan,
  ChartColumn,
  Images,
  Shapes,
  Palette,
  BoxSelect,
  Diff,
  Aperture,
  Move,
  Blend,
  ChartScatter,
  Camera,
  Type,
} from "lucide-react";
import type { AppOutletContext } from "@/AppLayout";
import {
  formatRelativeTime,
  getPinnedToolIds,
  getRecentActions,
  getRecentTools,
  isToolPinned,
  togglePinnedTool,
} from "@/lib/toolbox-storage";

const ToolCarousel = lazy(() => import("@/components/home/ToolCarousel").then((m) => ({ default: m.ToolCarousel })));

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "font-lab": Type,
  ec2: Server,
  "net-proxy": Globe,
  "net-interface": Wifi,
  env: Terminal,
  "toolchains-node": Braces,
  "toolchains-python": FlaskConical,
  "toolchains-bun": Braces,
  "toolchains-git": GitBranch,
  mirrors: Layers,
  nav: Link2,
  "pdf-viewer": FileText,
  nlp: FileCode2,
  "file-base64": FileCode2,
  "code-stats": ChartColumn,
  "look-scanned": Scan,
  "color-lab": Palette,
  "analytics-lab": ChartColumn,
  "segment-lab": Shapes,
  "geom-lab": Move,
  morphology: Aperture,
  "filter-lab": Blend,
  "detect-lab": ChartScatter,
  "template-match": BoxSelect,
  "image-diff": Diff,
  "webcam-capture": Camera,
  "cv-bench": Images,
};

function useDeferredReady(timeoutMs = 120): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const arm = () => {
      if (!cancelled) setReady(true);
    };
    // First paint shell, then fill heavy home sections.
    const ric =
      typeof window !== "undefined" && "requestIdleCallback" in window
        ? window.requestIdleCallback(arm, { timeout: timeoutMs })
        : null;
    const fallback = window.setTimeout(arm, timeoutMs);
    return () => {
      cancelled = true;
      if (ric != null && "cancelIdleCallback" in window) window.cancelIdleCallback(ric);
      window.clearTimeout(fallback);
    };
  }, [timeoutMs]);
  return ready;
}

export default function HomePage() {
  const { enabledToolIds, onOpenTool } = useOutletContext<AppOutletContext>();
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");
  const [pinVersion, setPinVersion] = useState(0);
  const [isPending, startTransition] = useTransition();
  const sectionsReady = useDeferredReady(100);

  const pinnedIds = useMemo(() => {
    void pinVersion;
    return getPinnedToolIds();
  }, [pinVersion]);
  const recentTools = useMemo(() => {
    void pinVersion;
    return getRecentTools(5);
  }, [pinVersion]);
  const recentActions = useMemo(() => {
    void pinVersion;
    return getRecentActions(5);
  }, [pinVersion]);

  const toolList = useMemo(() => {
    const navItems = getVisibleNavItems(enabledToolIds);
    return navItems.map((item) => {
      const tool = TOOLS.find((t) => t.id === item.toolId);
      return {
        id: item.id,
        toolId: item.toolId,
        label: item.label,
        desc: tool?.desc,
        tags: tool?.tags,
      };
    });
  }, [enabledToolIds]);
  const pinnedTools = useMemo(
    () =>
      pinnedIds
        .flatMap((id) => toolList.filter((t) => t.toolId === id || t.id === id))
        .filter((t, i, arr) => arr.findIndex((x) => x.id === t.id) === i),
    [pinnedIds, toolList],
  );

  const allTags = useMemo(() => [...new Set(toolList.flatMap((t) => t.tags || []))].sort(), [toolList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return toolList.filter((t) => {
      const matchSearch = !q || [t.label, t.desc || "", ...(t.tags || [])].some((s) => s.toLowerCase().includes(q));
      const matchTag = !tag || (t.tags || []).includes(tag);
      return matchSearch && matchTag;
    });
  }, [toolList, search, tag]);

  return (
    <PageShell>
      <ToolPageHead kicker="Home" title="工具" lead="搜索或按标签筛选，快速打开各功能模块。" />

      {(pinnedTools.length > 0 || recentTools.length > 0 || recentActions.length > 0) && (
        <div className="mb-6 grid gap-4 lg:grid-cols-2">
          {pinnedTools.length > 0 && (
            <div className="rounded-md border p-4">
              <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">固定工具</p>
              <div className="flex flex-wrap gap-2">
                {pinnedTools.map((t) => (
                  <Button key={t.id} type="button" variant="secondary" size="sm" onClick={() => onOpenTool(t.id)}>
                    {t.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {(recentTools.length > 0 || recentActions.length > 0) && (
            <div className="rounded-md border p-4">
              <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">最近</p>
              <ul className="space-y-1.5 text-sm">
                {recentTools.map((e) => {
                  const t = toolList.find((x) => x.toolId === e.id || x.id === e.id);
                  if (!t) return null;
                  return (
                    <li key={`tool-${e.id}`}>
                      <button type="button" className="text-primary hover:underline" onClick={() => onOpenTool(t.id)}>
                        {t.label}
                      </button>
                      <span className="text-muted-foreground ml-2 text-xs">{formatRelativeTime(e.at)}</span>
                    </li>
                  );
                })}
                {recentActions.map((e) => (
                  <li key={`action-${e.id}`} className="text-muted-foreground">
                    {e.label}
                    <span className="ml-2 text-xs">{formatRelativeTime(e.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-md flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <Input
            id="home-tool-search"
            className="h-10 pr-9 pl-9"
            placeholder="搜索工具名称、描述或标签…"
            value={search}
            onChange={(e) => {
              const v = e.target.value;
              startTransition(() => setSearch(v));
            }}
            aria-label="搜索工具"
          />
          {search && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2"
              onClick={() => startTransition(() => setSearch(""))}
              aria-label="清除搜索"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        <p className="text-muted-foreground text-sm">
          共 <span className="text-foreground font-medium">{filtered.length}</span> 个工具
          {isPending ? <span className="ml-2 text-xs">筛选中…</span> : null}
        </p>
      </div>

      {allTags.length > 0 && (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={tag || "all"}
          onValueChange={(v) => startTransition(() => setTag(v === "all" ? "" : (v ?? "")))}
          className="mb-6 flex max-h-28 flex-wrap justify-start gap-2 overflow-y-auto"
          aria-label="按标签筛选"
        >
          <ToggleGroupItem value="all" aria-label="全部标签">
            全部
          </ToggleGroupItem>
          {allTags.map((t) => (
            <ToggleGroupItem key={t} value={t} aria-label={`标签 ${t}`}>
              {t}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}

      {!sectionsReady ? (
        <CardsPageSkeleton count={6} />
      ) : (
        <>
          <Suspense fallback={null}>
            <ToolCarousel tools={toolList} icons={ICONS} fallbackIcon={Home} onOpen={onOpenTool} />
          </Suspense>

          {filtered.length === 0 ? (
            <EmptyState
              icon={Search}
              title="未找到匹配的工具"
              description={search || tag ? "试试调整搜索词或清除标签筛选。" : "请在设置中启用至少一个工具。"}
              action={
                (search || tag) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      startTransition(() => {
                        setSearch("");
                        setTag("");
                      });
                    }}
                  >
                    清除筛选
                  </Button>
                )
              }
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((t) => {
                const Icon = ICONS[t.id] ?? Home;
                return (
                  <Button
                    key={t.id}
                    type="button"
                    variant="ghost"
                    className="group h-auto w-full justify-start p-0 text-left font-normal hover:bg-transparent"
                    onClick={() => onOpenTool(t.id)}
                  >
                    <Card className="interactive-card w-full">
                      <CardHeader className="flex flex-row items-start gap-3 space-y-0 pb-3">
                        <div className="bg-muted text-foreground group-hover:bg-accent rounded-md p-2.5 transition-[background-color,transform] duration-200 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100">
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <CardTitle className="text-base">{t.label}</CardTitle>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 opacity-0 group-hover:opacity-100"
                                aria-label={isToolPinned(t.toolId) ? "取消固定" : "固定到首页"}
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  togglePinnedTool(t.toolId);
                                  setPinVersion((v) => v + 1);
                                }}
                              >
                                {isToolPinned(t.toolId) ? (
                                  <PinOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Pin className="h-3.5 w-3.5" />
                                )}
                              </Button>
                              <ArrowUpRight className="text-muted-foreground h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
                            </div>
                          </div>
                          {t.desc && <CardDescription className="mt-1.5 line-clamp-2">{t.desc}</CardDescription>}
                        </div>
                      </CardHeader>
                      {(t.tags?.length ?? 0) > 0 && (
                        <CardContent className="flex flex-wrap gap-1.5 pt-0">
                          {t.tags!.map((tg) => (
                            <Badge key={tg} variant="secondary" className="text-xs font-normal">
                              {tg}
                            </Badge>
                          ))}
                        </CardContent>
                      )}
                    </Card>
                  </Button>
                );
              })}
            </div>
          )}
        </>
      )}
    </PageShell>
  );
}
