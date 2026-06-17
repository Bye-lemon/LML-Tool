import type { ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SettingsSaveBarProps {
  saving?: boolean;
  onSave: () => void;
  saveLabel?: string;
  className?: string;
  extra?: ReactNode;
}

export function SettingsSaveBar({
  saving,
  onSave,
  saveLabel = "保存",
  className,
  extra,
}: SettingsSaveBarProps) {
  return (
    <div
      className={cn(
        "sticky bottom-0 z-10 -mx-6 mt-8 flex flex-wrap items-center gap-3 border-t bg-background/95 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:-mx-8 md:px-8",
        className
      )}
    >
      {extra}
      <Button type="button" disabled={saving} onClick={onSave}>
        {saving ? <Spinner size="sm" /> : null}
        {saveLabel}
      </Button>
    </div>
  );
}
