import { useId, type ReactNode } from "react";

interface ConfigFormSectionProps {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}

export function ConfigFormSection({ title, hint, children, action }: ConfigFormSectionProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="bg-card space-y-4 rounded-xl border p-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 id={titleId} className="text-sm font-semibold">
            {title}
          </h3>
          {hint ? <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
