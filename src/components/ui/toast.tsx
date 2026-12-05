import * as React from "react";
import { CheckCircle2, CircleAlert, Info, LoaderCircle, TriangleAlert, X } from "@/components/ui/fluent-icons";
import { Toast, ToastAction, ToastClose, ToastDescription, ToastTitle, type ToastData } from "@ui-sdk/react/toast";
import { cn } from "@/lib/utils";

const TOAST_ICONS = {
  success: CheckCircle2,
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  loading: LoaderCircle,
  default: Info,
} satisfies Record<
  ToastData["type"],
  React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>
>;

const TOAST_TONES: Record<ToastData["type"], string> = {
  success: "bg-success-surface text-success",
  error: "bg-destructive-surface text-destructive",
  warning: "bg-warning-surface text-warning",
  info: "bg-muted text-link",
  loading: "bg-muted text-muted-foreground",
  default: "bg-muted text-muted-foreground",
};

/**
 * Fluent toast surface rendered by the app OverlayHost. Keeps the Windows
 * flyout surfaces, status icon and focus ring instead of SDK default styles.
 */
export function FluentToast({ toast }: { toast: ToastData<React.ReactNode> }) {
  const Icon = TOAST_ICONS[toast.type] ?? TOAST_ICONS.default;
  return (
    <Toast
      className={cn(
        "windows-flyout border-border bg-popover text-popover-foreground duration-ui ease-fluent relative mb-2 flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 shadow-[var(--shadow-popover)] transition-[opacity,translate] last:mb-0 motion-reduce:transition-none",
        "data-ending-style:-translate-y-1 data-ending-style:opacity-0 data-starting-style:-translate-y-1 data-starting-style:opacity-0",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full", TOAST_TONES[toast.type])}
      >
        <Icon className={cn("size-3", toast.type === "loading" && "animate-spin")} />
      </span>
      <div className="min-w-0 flex-1">
        <ToastTitle className="block text-sm leading-5 font-medium" />
        <ToastDescription className="text-muted-foreground mt-0.5 block text-xs leading-4" />
      </div>
      <ToastAction className="focus-windows text-link hover:bg-accent shrink-0 self-center rounded-md px-2 py-1 text-xs font-medium transition-colors data-pending:opacity-60" />
      {toast.cancel ? (
        <ToastClose
          action={toast.cancel.onCancel}
          className="focus-windows text-foreground hover:bg-accent shrink-0 self-center rounded-md px-2 py-1 text-xs font-medium transition-colors"
        >
          {toast.cancel.label}
        </ToastClose>
      ) : null}
      <ToastClose
        aria-label="关闭"
        className="focus-windows text-muted-foreground hover:bg-accent hover:text-foreground -mr-1 inline-flex size-6 shrink-0 items-center justify-center self-start rounded-md transition-colors"
      >
        <X className="size-3.5" aria-hidden="true" />
      </ToastClose>
    </Toast>
  );
}

export function renderFluentToast(toast: ToastData<React.ReactNode>) {
  return <FluentToast toast={toast} />;
}
