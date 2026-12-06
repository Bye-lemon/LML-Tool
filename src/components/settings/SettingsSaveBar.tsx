import type { ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SettingsSaveBarProps {
  saving?: boolean;
  /** Blocks the action while the form has nothing to submit or is not ready. */
  disabled?: boolean;
  onSave: () => void;
  saveLabel?: string;
  className?: string;
  extra?: ReactNode;
}

export function SettingsSaveBar({
  saving,
  disabled,
  onSave,
  saveLabel = "保存",
  className,
  extra,
}: SettingsSaveBarProps) {
  return (
    <div
      className={cn(
        "fluent-toolbar sticky bottom-0 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3",
        className,
      )}
    >
      {extra}
      <div className="ml-auto">
        <Button type="button" disabled={saving || disabled} onClick={onSave}>
          {saving ? <Spinner size="sm" /> : null}
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}
