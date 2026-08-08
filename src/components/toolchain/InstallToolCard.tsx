import type { ReactNode } from "react";
import { DataTableCard } from "@/components/layout/DataTableCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function InstallToolCard({
  title,
  description,
  installed,
  installedLabel = "已安装",
  command,
  installLabel,
  installing,
  onInstall,
  manualOnly,
  manualContent,
  externalHref,
  externalLabel,
  children,
}: {
  title: string;
  description?: string;
  installed?: boolean;
  installedLabel?: string;
  command?: string;
  installLabel?: string;
  installing?: boolean;
  onInstall?: () => void;
  manualOnly?: boolean;
  manualContent?: ReactNode;
  externalHref?: string;
  externalLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="border-border/70 bg-card rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="font-medium">{title}</h3>
          {description ? <p className="text-muted-foreground text-sm">{description}</p> : null}
        </div>
        {installed ? (
          <Badge variant="success" className="shrink-0">
            {installedLabel}
          </Badge>
        ) : (
          <Badge variant="outline" className="shrink-0">
            未安装
          </Badge>
        )}
      </div>

      <div className="mt-3 space-y-3">
        {command ? (
          <div className="border-border/50 bg-muted/30 rounded-md border px-3 py-2">
            <code className="text-muted-foreground font-mono text-[11px] leading-relaxed break-all">{command}</code>
          </div>
        ) : null}

        {manualOnly && manualContent ? <div className="text-muted-foreground text-sm">{manualContent}</div> : null}

        {children}

        <div className="flex flex-wrap items-center gap-2">
          {!installed && !manualOnly && onInstall && installLabel ? (
            <Button type="button" size="sm" disabled={installing} onClick={onInstall}>
              {installing ? <Spinner size="xs" /> : null}
              {installLabel}
            </Button>
          ) : null}
          {externalHref ? (
            <Button type="button" variant="outline" size="sm" asChild>
              <a href={externalHref} target="_blank" rel="noreferrer">
                {externalLabel ?? "查看安装说明"}
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function InstallSection({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <DataTableCard title={title} description={note} className="mb-0">
      <div className="grid gap-3">{children}</div>
    </DataTableCard>
  );
}

export function InstallManualHint({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-sm">{children}</p>;
}

export function InstallCommandBlock({ children }: { children: ReactNode }) {
  return (
    <div className="border-border/50 bg-muted/30 rounded-md border px-3 py-2">
      <code className="text-muted-foreground font-mono text-[11px] leading-relaxed break-all">{children}</code>
    </div>
  );
}
