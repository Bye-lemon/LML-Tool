import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { StaggerList } from "@/components/layout/motion";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TOOLS } from "@/lib/tools";
import { NAV_ICONS } from "@/lib/icons";
import { cn } from "@/lib/utils";

interface FeatureToggleProps {
  enabledToolIds: Set<string>;
  onChangeEnabledTools: (ids: Set<string>) => void;
}

export default function FeatureToggle({ enabledToolIds, onChangeEnabledTools }: FeatureToggleProps) {
  const allTools = useMemo(() => TOOLS.filter((t) => t.id !== "home"), []);
  const defaultEnabled = useMemo(() => new Set(allTools.map((t) => t.id)), [allTools]);
  const [enabledSet, setEnabledSet] = useState<Set<string>>(() => new Set(enabledToolIds));
  const [query, setQuery] = useState("");

  useEffect(() => {
    setEnabledSet(new Set(enabledToolIds));
  }, [enabledToolIds]);

  const emitChange = useCallback(
    (nextSet: Set<string>) => {
      setEnabledSet(nextSet);
      onChangeEnabledTools(new Set(nextSet));
    },
    [onChangeEnabledTools],
  );

  const toolMatches = useCallback(
    (t: (typeof allTools)[number]) => {
      if (!query) return true;
      const hay = [t.label, t.desc || "", ...(t.tags || [])].join(" ").toLowerCase();
      return hay.includes(query.toLowerCase());
    },
    [query],
  );

  const filteredTools = useMemo(() => allTools.filter(toolMatches), [allTools, toolMatches]);

  const enabledCount = Array.from(enabledSet).filter((id) => defaultEnabled.has(id)).length;
  const totalCount = allTools.length;

  const toggleTool = (id: string, checked: boolean) => {
    const next = new Set(enabledSet);
    if (checked) next.add(id);
    else next.delete(id);
    emitChange(next);
  };

  const enableAll = () => {
    const next = new Set(enabledSet);
    allTools.forEach((t) => next.add(t.id));
    emitChange(next);
  };

  const disableAll = () => {
    emitChange(new Set());
  };

  const restoreDefault = () => {
    emitChange(new Set(defaultEnabled));
  };

  return (
    <>
      <ToolPageHead
        kicker="Features"
        title="功能开关"
        lead="控制左侧导航与首页可见的工具。关闭不会删除任何配置文件。"
        note={
          <span>
            已启用 <strong className="text-foreground">{enabledCount}</strong> / {totalCount}
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={enableAll}>
              全开
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={disableAll}>
              全关
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={restoreDefault}>
              恢复默认
            </Button>
          </div>
        }
      />

      <div className="relative mb-6 max-w-md">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
        <Input
          type="search"
          className="pr-9 pl-9"
          placeholder="搜索功能、标签…"
          aria-label="搜索功能"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuery("");
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        {query.trim() && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2"
            aria-label="清除搜索"
            onClick={() => setQuery("")}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {filteredTools.length === 0 ? (
        <EmptyState icon={Search} title="未找到匹配的功能" description="试试调整搜索关键词。" />
      ) : (
        <StaggerList className="grid gap-4 sm:grid-cols-2">
          {filteredTools.map((t) => {
            const checked = enabledSet.has(t.id);
            const tags = (t.tags || []).slice(0, 3);
            const iconHtml = NAV_ICONS[t.id as keyof typeof NAV_ICONS] || "";
            return (
              <Card
                key={t.id}
                className={cn("interactive-card group cursor-pointer", checked && "border-foreground/30 bg-muted")}
                onClick={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest("[role=switch]")) return;
                  toggleTool(t.id, !checked);
                }}
              >
                <CardHeader className="flex flex-row items-start gap-3 space-y-0 pb-2">
                  <div
                    className="bg-muted text-foreground flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-[background-color,transform] duration-200 group-hover:scale-105 motion-reduce:transition-none"
                    aria-hidden="true"
                    dangerouslySetInnerHTML={{ __html: iconHtml }}
                  />
                  <div className="min-w-0 flex-1">
                    <CardTitle className="text-base">{t.label}</CardTitle>
                    {t.desc ? <CardDescription className="mt-1 line-clamp-2">{t.desc}</CardDescription> : null}
                  </div>
                  <Switch
                    checked={checked}
                    aria-label={`切换 ${t.label}`}
                    onCheckedChange={(v) => toggleTool(t.id, v)}
                  />
                </CardHeader>
                {tags.length > 0 && (
                  <CardContent className="flex flex-wrap gap-1.5 pt-0">
                    {tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="text-xs font-normal">
                        {tag}
                      </Badge>
                    ))}
                  </CardContent>
                )}
              </Card>
            );
          })}
        </StaggerList>
      )}
    </>
  );
}
