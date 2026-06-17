import type { ReactNode } from "react";

interface ConfigFormSectionProps {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}

export function ConfigFormSection({ title, hint, children, action }: ConfigFormSectionProps) {
  return (
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="space-y-3">{children}</div>
      {action}
    </section>
  );
}
