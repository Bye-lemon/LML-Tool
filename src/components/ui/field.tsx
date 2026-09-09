import { useId, type ReactElement, type ReactNode } from "react";
import { Slot } from "@radix-ui/react-slot";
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
  return (
    <div className={cn("space-y-2", className)} aria-busy={busy || undefined}>
      <Label htmlFor={id}>{label}</Label>
      <Slot id={id} aria-describedby={describedBy} aria-invalid={Boolean(error)}>
        {children}
      </Slot>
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
