import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { TOOLS } from "@/lib/tools";
import { NAV_ICONS } from "@/app/meta.js";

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
    [onChangeEnabledTools]
  );

  const toolMatches = useCallback(
    (t: (typeof allTools)[number]) => {
      if (!query) return true;
      const hay = [t.label, t.desc || "", ...(t.tags || [])].join(" ").toLowerCase();
      return hay.includes(query.toLowerCase());
    },
    [query]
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
      <header className="settings-console-head settings-page-head">
        <span className="settings-console-kicker">features</span>
        <div className="settings-page-title-row">
          <h1 className="settings-page-title">功能开关</h1>
          <span className="settings-page-meta">
            <span className="settings-page-meta-dot" />
            已启用 <strong>{enabledCount}</strong> / {totalCount}
          </span>
        </div>
        <p className="settings-console-lead settings-hint">
          控制左侧导航与首页可见的工具。关闭不会删除任何配置文件。
        </p>

        <div className="feature-toggle-toolbar settings-console-toolbar">
          <div className="feature-toggle-search relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              className="feature-toggle-search-input pl-9"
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
            <button
              type="button"
              className={`feature-toggle-search-clear ${query.trim() ? "visible" : ""}`}
              aria-label="清除搜索"
              title="清除"
              onClick={() => setQuery("")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="feature-toggle-actions">
            <Button type="button" variant="link" className="h-auto p-0" onClick={enableAll}>
              全开
            </Button>
            <Button type="button" variant="link" className="h-auto p-0" onClick={disableAll}>
              全关
            </Button>
            <Button type="button" variant="secondary" onClick={restoreDefault}>
              恢复默认
            </Button>
          </div>
        </div>
      </header>

      <div className="feature-toggle-grid" id="feature-toggle-grid">
        {filteredTools.length === 0 ? (
          <div className="feature-toggle-empty">
            <p className="empty">未找到匹配的功能</p>
          </div>
        ) : (
          filteredTools.map((t) => {
            const checked = enabledSet.has(t.id);
            const tags = (t.tags || []).slice(0, 3);
            const iconHtml = NAV_ICONS[t.id as keyof typeof NAV_ICONS] || "";
            return (
              <article
                key={t.id}
                className="feature-card cursor-pointer"
                data-tool-id={t.id}
                onClick={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest(".feature-switch") || target.closest("[role=switch]")) return;
                  toggleTool(t.id, !checked);
                }}
              >
                <div className="feature-card-head">
                  <div
                    className="feature-card-icon"
                    aria-hidden="true"
                    dangerouslySetInnerHTML={{ __html: iconHtml }}
                  />
                  <div className="feature-card-title-wrap">
                    <h3 className="feature-card-title">{t.label}</h3>
                    {t.desc ? <p className="feature-card-desc">{t.desc}</p> : null}
                  </div>
                  <label className="feature-switch" aria-label={`切换 ${t.label}`}>
                    <Switch
                      className="feature-switch-input"
                      checked={checked}
                      onCheckedChange={(v) => toggleTool(t.id, v)}
                    />
                  </label>
                </div>
                {tags.length ? (
                  <div className="feature-card-tags">
                    {tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="feature-card-tag">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <div className="feature-card-tags feature-card-tags-empty" />
                )}
              </article>
            );
          })
        )}
      </div>
    </>
  );
}
