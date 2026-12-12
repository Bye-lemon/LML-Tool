import { useMemo, useState } from "react";
import { ChevronDown, FolderTree } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ProfileOption {
  path: string;
  label: string;
}

interface ProfileSwitcherProps {
  value: string;
  options: ProfileOption[];
  onChange: (path: string) => void;
  disabled?: boolean;
}

/** Fluent 弹层风格的 profile 选择器：只在"检查"阶段可切换。 */
export function ProfileSwitcher({ value, options, onChange, disabled }: ProfileSwitcherProps) {
  const [open, setOpen] = useState(false);
  const current = useMemo(() => options.find((option) => option.path === value) ?? options[0], [options, value]);

  if (options.length <= 1) {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
        <FolderTree className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="font-mono break-all">{value || "未找到 profile"}</span>
      </span>
    );
  }

  return (
    <div className="relative">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className="gap-1.5"
      >
        <FolderTree className="size-4" aria-hidden="true" />
        <span className="font-mono text-xs">{current?.label ?? "选择 profile"}</span>
        <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
      </Button>
      {open ? (
        <div
          role="listbox"
          aria-label="选择 DSH profile"
          className="windows-flyout border-border bg-popover absolute top-full right-0 z-40 mt-1 min-w-56 rounded-lg border p-1 shadow-[var(--shadow-popover)]"
        >
          {options.map((option) => (
            <button
              key={option.path}
              type="button"
              role="option"
              aria-selected={option.path === value}
              onClick={() => {
                setOpen(false);
                onChange(option.path);
              }}
              className={cn(
                "focus-windows hover:bg-accent flex w-full flex-col items-start rounded-md px-3 py-1.5 text-left text-sm",
                option.path === value && "bg-accent",
              )}
            >
              <span className="font-medium">{option.label}</span>
              <span className="text-muted-foreground font-mono text-[11px] break-all">{option.path}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
