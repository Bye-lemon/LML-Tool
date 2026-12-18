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
  /** Optional left-side status text, e.g. an unsaved notice. */
  message?: ReactNode;
  /** Optional secondary action rendered before the save button. */
  onCancel?: () => void;
  cancelLabel?: string;
  cancelDisabled?: boolean;
  /** Optional error shown in the bar, e.g. a failed save. */
  error?: ReactNode;
}

export function SettingsSaveBar({
  saving,
  disabled,
  onSave,
  saveLabel = "保存",
  className,
  extra,
  message,
  onCancel,
  cancelLabel = "撤销更改",
  cancelDisabled,
  error,
}: SettingsSaveBarProps) {
  return (
    <div
      className={cn(
        "fluent-toolbar sticky bottom-0 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {message ? (
          <span role="status" className="text-sm font-medium">
            {message}
          </span>
        ) : null}
        {extra}
        {error ? (
          <span role="alert" className="text-destructive text-sm">
            {error}
          </span>
        ) : null}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {onCancel ? (
          <Button type="button" variant="outline" disabled={saving || cancelDisabled} onClick={onCancel}>
            {cancelLabel}
          </Button>
        ) : null}
        <Button type="button" disabled={saving || disabled} onClick={onSave}>
          {saving ? <Spinner size="sm" /> : null}
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}
