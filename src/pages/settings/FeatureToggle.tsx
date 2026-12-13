import { useCallback, useMemo, useState } from "react";
import { Search, X, Wrench } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt } from "@/components/layout/state-art";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { StaggerList } from "@/components/layout/motion";
import { Card } from "@/components/ui/card";
import { TOOLS } from "@/lib/tools";
import { TOOL_ICONS } from "@/lib/tool-icons";
import { STATE_COPY } from "@/lib/state-copy";
import { SettingsRow } from "@/components/settings/SettingsRow";

interface FeatureToggleProps {
  enabledToolIds: Set<string>;
  onChangeEnabledTools: (ids: Set<string>) => void;
}

export default function FeatureToggle({ enabledToolIds, onChangeEnabledTools }: FeatureToggleProps) {
  const allTools = useMemo(() => TOOLS.filter((t) => t.id !== "home"), []);
  const defaultEnabled = useMemo(() => new Set(allTools.map((t) => t.id)), [allTools]);
  const [enabledSet, setEnabledSet] = useState<Set<string>>(() => new Set(enabledToolIds));
  const [query, setQuery] = useState("");

  const [previousEnabled, setPreviousEnabled] = useState(enabledToolIds);
  if (previousEnabled !== enabledToolIds) {
    setPreviousEnabled(enabledToolIds);
    setEnabledSet(new Set(enabledToolIds));
  }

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

  return (
    <>
      <ToolPageHead
        headingLevel={2}
        title="工具可见性"
        help="关闭只影响左侧导航与首页的显示，不会删除任何配置文件。"
        actions={
          <>
            <span className="text-muted-foreground text-xs tabular-nums">
              已显示 <strong className="text-foreground font-medium">{enabledCount}</strong> / {totalCount}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={enableAll}>
                全部显示
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={disableAll}>
                全部隐藏
              </Button>
            </div>
          </>
        }
      />

      <div className="relative mb-3 max-w-md">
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
            className="absolute top-1/2 right-1 h-8 w-8 -translate-y-1/2"
            aria-label="清除搜索"
            onClick={() => setQuery("")}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {filteredTools.length === 0 ? (
        <EmptyState
          className="py-6"
          illustration={<SearchArt className="w-[160px]" />}
          title={STATE_COPY["no-results"].title}
          description={`没有名称或标签包含「${query.trim()}」的功能。`}
          quote={STATE_COPY["no-results"].quote}
          quoteBy={STATE_COPY["no-results"].quoteBy}
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => setQuery("")}>
              {STATE_COPY["no-results"].action}
            </Button>
          }
        />
      ) : (
        <StaggerList className="responsive-cards">
          {filteredTools.map((t) => {
            const checked = enabledSet.has(t.id);
            const Icon = TOOL_ICONS[t.id] ?? Wrench;
            return (
              <Card key={t.id} className={checked ? "border-primary/30" : undefined}>
                <SettingsRow
                  title={t.label}
                  description={t.desc}
                  htmlFor={`tool-visible-${t.id}`}
                  icon={<Icon className="size-5" />}
                >
                  <Switch
                    id={`tool-visible-${t.id}`}
                    checked={checked}
                    aria-label={`切换 ${t.label}`}
                    onCheckedChange={(v) => toggleTool(t.id, v)}
                  />
                </SettingsRow>
              </Card>
            );
          })}
        </StaggerList>
      )}
    </>
  );
}
