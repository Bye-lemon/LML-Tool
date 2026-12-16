import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * 开发环境里“一行：名称 + 说明 + 动作”的统一外壳。
 * 版本行、软件源行、安装实例行都用它，避免每处各写一套边框与间距。
 */
export function WorkbenchListRow({
  title,
  description,
  meta,
  actions,
  inline = false,
  className,
  descriptionClassName,
}: {
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** true：标题与元信息同一行（版本、状态）；false：标题在上、说明在下（软件源）。 */
  inline?: boolean;
  className?: string;
  /** 长内容（证据、路径）需要换行时传入 break-all / whitespace-pre-wrap。 */
  descriptionClassName?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2 border-t px-3 py-2 first:border-t-0", className)}>
      <div className={cn("min-w-0 flex-1", inline ? "flex flex-wrap items-center gap-2" : "space-y-0.5")}>
        <span className={inline ? undefined : "text-sm"}>{title}</span>
        {description && (
          <span
            className={cn("text-muted-foreground block max-w-full truncate font-mono text-xs", descriptionClassName)}
          >
            {description}
          </span>
        )}
      </div>
      {meta}
      {actions && <div className="ms-auto flex flex-wrap gap-1.5">{actions}</div>}
    </div>
  );
}
