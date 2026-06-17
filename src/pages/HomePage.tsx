import { useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { ArrowUpRight, Search, X } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { EmptyState } from "@/components/layout/EmptyState";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TOOLS } from "@/lib/tools";
import { Home, Server, Globe, Terminal, Link2, FileText, FileCode2 } from "lucide-react";
import { StaggerList } from "@/components/layout/motion";
import type { AppOutletContext } from "@/AppLayout";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  ec2: Server,
  net: Globe,
  env: Terminal,
  nav: Link2,
  "pdf-viewer": FileText,
  "file-base64": FileCode2,
};

export default function HomePage() {
  const { enabledToolIds, onOpenTool } = useOutletContext<AppOutletContext>();
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");

  const toolList = useMemo(
    () => TOOLS.filter((t) => t.id !== "home" && enabledToolIds.has(t.id)),
    [enabledToolIds],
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

      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-10 pl-9 pr-9"
            placeholder="搜索工具名称、描述或标签…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="搜索工具"
          />
          {search && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2"
              onClick={() => setSearch("")}
              aria-label="清除搜索"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          共 <span className="font-medium text-foreground">{filtered.length}</span> 个工具
        </p>
      </div>

      {allTags.length > 0 && (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={tag || "all"}
          onValueChange={(v) => setTag(v === "all" ? "" : v)}
          className="mb-6 flex flex-wrap justify-start gap-2"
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
                  setSearch("");
                  setTag("");
                }}
              >
                清除筛选
              </Button>
            )
          }
        />
      ) : (
        <StaggerList className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" staggerMs={50}>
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
                <Card className="w-full transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-primary/50 group-hover:shadow-md group-active:scale-[0.99]">
                  <CardHeader className="flex flex-row items-start gap-3 space-y-0 pb-3">
                    <div className="rounded-xl bg-primary/10 p-2.5 text-primary transition-colors group-hover:bg-primary/15">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="text-base">{t.label}</CardTitle>
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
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
        </StaggerList>
      )}
    </PageShell>
  );
}
