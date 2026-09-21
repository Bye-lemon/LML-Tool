import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PageEnter } from "@/components/layout/motion";

interface PageShellProps {
  children: ReactNode;
  className?: string;
  /** Workbench intent; all pages now use the available window width. */
  wide?: boolean;
  /** 关闭进入动画（如骨架屏阶段） */
  noEnter?: boolean;
}

export function PageShell({ children, className, wide, noEnter }: PageShellProps) {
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

  if (noEnter) return inner;
  return <PageEnter>{inner}</PageEnter>;
}
