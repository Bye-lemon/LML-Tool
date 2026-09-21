import { useId, type ReactNode } from "react";
import { Label } from "@/components/ui/label";

/** The control owns interaction; the row never nests a button around a control. */
export function SettingsRow({
  title,
  description,
  htmlFor,
  icon,
  children,
}: {
  title: string;
  description?: string;
  htmlFor: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const descriptionId = useId();
  return (
    <div
      className="settings-row"
      role="group"
      aria-label={title}
      aria-describedby={description ? descriptionId : undefined}
    >
      {icon && (
        <span className="text-muted-foreground shrink-0" aria-hidden="true">
          {icon}
        </span>
      )}
      <div className="settings-row-content">
        <Label htmlFor={htmlFor} className="text-sm font-medium">
          {title}
        </Label>
        {description && (
          <p id={descriptionId} className="text-muted-foreground mt-1 text-xs leading-relaxed">
            {description}
          </p>
        )}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}
