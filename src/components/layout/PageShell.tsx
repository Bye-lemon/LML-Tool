import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PageEnter } from "@/components/layout/motion";

interface PageShellProps {
  children: ReactNode;
  className?: string;
  wide?: boolean;
  /** 关闭进入动画（如骨架屏阶段） */
  noEnter?: boolean;
}

export function PageShell({ children, className, wide, noEnter }: PageShellProps) {
  const inner = (
    <div
      className={cn(
        "page-shell mx-auto w-full max-w-[75rem] min-w-0 p-3 sm:p-4 lg:p-6",
        wide ? "max-w-7xl" : undefined,
        className,
      )}
    >
      {children}
    </div>
  );

  if (noEnter) return inner;
  return <PageEnter>{inner}</PageEnter>;
}
