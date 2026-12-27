import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Plus } from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";

interface EditableRuleTableProps {
  columns: readonly string[];
  gridClassName: string;
  children: ReactNode;
  addLabel?: string;
  onAdd?: () => void;
  footerMeta?: ReactNode;
  ariaLabel?: string;
  className?: string;
}

/**
 * Compact single-header editable table used for nested config collections
 * (bypass rules, nav links, EC2 machine mappings, env variable definitions).
 */
export function EditableRuleTable({
  columns,
  gridClassName,
  children,
  addLabel,
  onAdd,
  footerMeta,
  ariaLabel,
  className,
}: EditableRuleTableProps) {
  return (
    <div
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      className={cn(
        "border-border @container/rules overflow-hidden rounded-md border bg-[var(--surface-inset)]",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          "border-border bg-muted/40 text-muted-foreground hidden gap-2 border-b px-2.5 py-1.5 text-[11px] font-medium @min-[32rem]/rules:grid",
          gridClassName,
        )}
      >
        {columns.map((col, idx) => (
          <span key={idx} className="truncate">
            {col}
          </span>
        ))}
      </div>
      <div className="divide-border divide-y">{children}</div>
      {onAdd || footerMeta ? (
        <div className="border-border bg-muted/30 flex flex-wrap items-center justify-between gap-2 border-t px-2.5 py-1.5">
          {onAdd && addLabel ? (
            <Button type="button" variant="outline" size="sm" onClick={onAdd}>
              <Plus className="mr-1 h-4 w-4" />
              {addLabel}
            </Button>
          ) : (
            <span />
          )}
          {footerMeta ? <span className="text-muted-foreground text-[11px]">{footerMeta}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
