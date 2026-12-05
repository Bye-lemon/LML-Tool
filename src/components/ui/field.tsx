import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Uncontrolled/state-owned fields share the same accessible contract as RHF FormControl. */
export function Field({
  id: suppliedId,
  label,
  description,
  error,
  busy,
  children,
  className,
}: {
  id?: string;
  label: ReactNode;
  description?: ReactNode;
  error?: string;
  busy?: boolean;
  children: ReactElement;
  className?: string;
}) {
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const describedBy =
    [description ? `${id}-description` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  const control = {
    id,
    "aria-describedby": describedBy,
    "aria-invalid": Boolean(error),
  };
  const cloned = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, control)
    : children;
  return (
    <div className={cn("space-y-2", className)} aria-busy={busy || undefined}>
      <Label htmlFor={id}>{label}</Label>
      {cloned}
      {description && (
        <p id={`${id}-description`} className="text-muted-foreground text-xs">
          {description}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
