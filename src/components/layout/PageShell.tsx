import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageShellProps {
  children: ReactNode;
  className?: string;
  /** Workbench intent; all pages now use the available window width. */
  wide?: boolean;
}

export function PageShell({ children, className, wide }: PageShellProps) {
  const inner = (
    <div
      className={cn(
        "page-shell @container/page mx-auto w-full min-w-0 p-3 lg:p-4",
        wide ? "page-shell-workbench" : undefined,
        className,
      )}
    >
      {children}
    </div>
  );

  return inner;
}
