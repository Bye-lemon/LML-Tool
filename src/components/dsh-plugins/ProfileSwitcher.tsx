import { useMemo } from "react";
import { FolderTree } from "@/components/ui/fluent-icons";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";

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

/** Fluent 选择器：profile 只在「检查」阶段可切换，完整路径在弹层里换行显示。 */
export function ProfileSwitcher({ value, options, onChange, disabled }: ProfileSwitcherProps) {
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
    <Select value={value} onValueChange={(next) => onChange(next)} disabled={disabled}>
      <SelectTrigger aria-label="选择 DSH profile" className="h-8 w-auto min-w-0 gap-1.5 px-2 text-xs">
        <FolderTree className="size-4 shrink-0" aria-hidden="true" />
        <span className="max-w-56 truncate font-mono text-xs">{current?.label ?? "选择 profile"}</span>
      </SelectTrigger>
      <SelectContent className="min-w-56">
        {options.map((option) => (
          <SelectItem key={option.path} value={option.path} className="items-start">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{option.label}</span>
              <span className="text-muted-foreground font-mono text-[11px] break-all">{option.path}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
