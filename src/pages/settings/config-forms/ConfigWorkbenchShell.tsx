import { useId, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Plus, Search } from "@/components/ui/fluent-icons";
import { STATE_COPY } from "@/lib/state-copy";
import { cn } from "@/lib/utils";

export interface ConfigWorkbenchItem {
  key: string;
  title: string;
  subtitle?: string;
  badge?: string;
  badgeVariant?: "default" | "secondary" | "outline" | "success" | "warning" | "destructive";
  hasError?: boolean;
  searchText?: string;
}

interface ConfigSegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
}

export function ConfigSegmentedSwitch<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: {
  value: T;
  options: readonly ConfigSegmentedOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "border-border bg-muted/60 grid gap-0.5 rounded-md border p-0.5",
        options.length <= 2
          ? "grid-cols-2"
          : options.length === 3
            ? "grid-cols-3"
            : "grid-cols-[repeat(auto-fit,minmax(3.5rem,1fr))]",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          // Selectable segmented tab row item (design-spec §6.8)
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "focus-windows min-h-7 min-w-0 truncate rounded-[4px] px-2 py-1 text-xs font-medium transition-colors",
              active
                ? "bg-card text-foreground shadow-[var(--shadow-raised)]"
                : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface ConfigWorkbenchShellProps {
  listLabel: string;
  header?: ReactNode;
  items: readonly ConfigWorkbenchItem[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  addLabel?: string;
  onAdd?: () => void;
  addDisabled?: boolean;
  searchPlaceholder?: string;
  searchable?: boolean;
  emptyListText?: string;
  detailAriaLabel?: string;
  detail: ReactNode;
  className?: string;
}

export function ConfigWorkbenchShell({
  listLabel,
  header,
  items,
  selectedIndex,
  onSelect,
  addLabel,
  onAdd,
  addDisabled,
  searchPlaceholder = "筛选名称或 ID…",
  searchable,
  emptyListText = STATE_COPY.empty.title,
  detailAriaLabel,
  detail,
  className,
}: ConfigWorkbenchShellProps) {
  const [query, setQuery] = useState("");
  const showSearch = searchable ?? items.length >= 4;
  const trimmed = query.trim().toLowerCase();

  const visible = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (!trimmed) return true;
      const hay = `${item.title} ${item.subtitle ?? ""} ${item.badge ?? ""} ${item.searchText ?? ""}`.toLowerCase();
      return hay.includes(trimmed);
    });

  const safeIndex = items.length > 0 ? Math.min(Math.max(selectedIndex, 0), items.length - 1) : -1;

  return (
    <div className={cn("@container/config min-w-0", className)}>
      <div className="grid min-w-0 gap-3 @min-[44rem]/config:grid-cols-[15rem_minmax(0,1fr)] @min-[44rem]/config:items-start @min-[64rem]/config:grid-cols-[16.5rem_minmax(0,1fr)]">
        <aside
          aria-label={listLabel}
          className="border-border bg-card/70 flex max-h-[16rem] min-w-0 flex-col overflow-hidden rounded-lg border @min-[44rem]/config:sticky @min-[44rem]/config:top-3 @min-[44rem]/config:max-h-[calc(100dvh-13rem)]"
        >
          {header || showSearch ? (
            <div className="border-border space-y-2 border-b p-2">
              {header}
              {showSearch ? (
                <div className="relative flex items-center">
                  <Search className="text-muted-foreground pointer-events-none absolute left-2.5 h-3.5 w-3.5" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    aria-label={`筛选${listLabel}`}
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex min-h-[4rem] flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
            {visible.length === 0 ? (
              <p className="text-muted-foreground px-3 py-5 text-center text-xs">
                {trimmed ? STATE_COPY["no-results"].title : emptyListText}
              </p>
            ) : (
              visible.map(({ item, index }) => {
                const selected = index === safeIndex;
                return (
                  // Master list selectable row (design-spec §6.8)
                  <button
                    key={item.key}
                    type="button"
                    aria-current={selected ? "true" : undefined}
                    onClick={() => onSelect(index)}
                    className={cn(
                      "focus-windows relative flex w-full min-w-0 flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors",
                      selected
                        ? "bg-selected border-primary/40 text-foreground"
                        : "text-foreground hover:bg-accent/70 border-transparent",
                    )}
                  >
                    {selected ? (
                      <span
                        aria-hidden="true"
                        className="bg-primary absolute top-2 bottom-2 left-0.5 w-[3px] rounded-full"
                      />
                    ) : null}
                    <div className="flex min-w-0 items-center justify-between gap-2 pl-1.5">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {item.hasError ? (
                          <span className="bg-destructive h-1.5 w-1.5 shrink-0 rounded-full" title="此项有校验错误" />
                        ) : null}
                        <span className="truncate text-[13px] font-medium">{item.title}</span>
                        {item.hasError ? <span className="sr-only">（有校验错误）</span> : null}
                      </span>
                      {item.badge ? (
                        <Badge variant={item.badgeVariant ?? "secondary"} className="shrink-0 px-1.5 py-0 text-[11px]">
                          {item.badge}
                        </Badge>
                      ) : null}
                    </div>
                    {item.subtitle ? (
                      <span className="text-muted-foreground truncate pl-1.5 font-mono text-[11px]">
                        {item.subtitle}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>

          {onAdd && addLabel ? (
            <div className="border-border border-t p-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full justify-center"
                disabled={addDisabled}
                onClick={onAdd}
              >
                <Plus className="mr-1 h-4 w-4" />
                {addLabel}
              </Button>
            </div>
          ) : null}
        </aside>

        <Card as="section" aria-label={detailAriaLabel} className="@container/config min-w-0 space-y-5 p-4">
          {detail}
        </Card>
      </div>
    </div>
  );
}

export function ConfigDetailHeader({
  title,
  subtitle,
  badge,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="border-border flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b pb-3">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="truncate text-[15px] leading-6 font-semibold">{title}</h3>
          {badge}
        </div>
        {subtitle ? <div className="text-muted-foreground truncate text-xs">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div> : null}
    </div>
  );
}

export function ConfigFieldGroup({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <div role="group" aria-labelledby={headingId} className="space-y-2.5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 id={headingId} className="text-muted-foreground text-xs font-semibold">
            {title}
          </h4>
          {hint ? <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </div>
  );
}
