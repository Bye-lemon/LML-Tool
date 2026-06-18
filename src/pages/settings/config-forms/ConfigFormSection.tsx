import type { ReactNode } from "react";

interface ConfigFormSectionProps {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}

export function ConfigFormSection({ title, hint, children, action }: ConfigFormSectionProps) {
  return (
    <section className="bg-card space-y-4 rounded-xl border p-4">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint ? <p className="text-muted-foreground text-sm">{hint}</p> : null}
      </div>
      <div className="space-y-3">{children}</div>
      {action}
    </section>
  );
}
