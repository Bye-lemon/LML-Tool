import { useState, type ReactNode } from "react";

/** Mount expensive readers only while their section is expanded. */
export function TraceWorkspaceSection({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className="bg-card min-w-0 rounded-lg border p-3"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-medium">{title}</summary>
      {open && <div className="mt-3 min-w-0">{children}</div>}
    </details>
  );
}
