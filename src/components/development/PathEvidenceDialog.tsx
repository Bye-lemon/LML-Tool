import { useState } from "react";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt } from "@/components/layout/state-art";
import { Button } from "@/components/ui/button";
import { Search } from "@/components/ui/fluent-icons";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { STATE_COPY } from "@/lib/state-copy";
import type { WorkbenchScan } from "@/lib/generated/specta-bindings";

export function PathEvidenceDialog({ scan, onClose }: { scan: WorkbenchScan; onClose: () => void }) {
  const [filter, setFilter] = useState("");
  const trimmed = filter.trim().toLocaleLowerCase();
  const entries = trimmed
    ? scan.pathEntries.filter((entry) => entry.path.toLocaleLowerCase().includes(trimmed))
    : scan.pathEntries;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>PATH 目录 · {scan.pathEntries.length}</DialogTitle>
          <DialogDescription className="text-xs">
            {scan.context} · <span className="font-mono">{scan.directory}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {scan.pathEntries.length > 0 ? (
            <div className="relative flex items-center">
              <Search className="text-muted-foreground pointer-events-none absolute left-2.5 h-3.5 w-3.5" />
              <Input
                className="h-8 pl-8 text-xs"
                aria-label="筛选 PATH 目录"
                placeholder="筛选 PATH 目录…"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            </div>
          ) : null}
          <div
            role="region"
            aria-label="当前应用进程 PATH 目录"
            tabIndex={entries.length > 0 ? 0 : undefined}
            className="focus-windows border-border max-h-[55dvh] overflow-auto rounded-md border bg-[var(--surface-inset)] p-3"
          >
            {entries.length > 0 ? (
              <ol className="space-y-1.5">
                {entries.map((entry) => (
                  <li key={entry.index} className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span className="text-muted-foreground w-7 shrink-0 text-right tabular-nums">
                      {entry.index + 1}.
                    </span>
                    <span className="min-w-0 flex-1 break-all">{entry.path}</span>
                    {!entry.exists && <span className="text-warning shrink-0">当前不可访问</span>}
                    {entry.duplicate && <span className="text-muted-foreground shrink-0">重复项</span>}
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState
                className="border-0 bg-transparent px-3 py-6"
                illustration={trimmed ? <SearchArt className="w-[120px]" /> : undefined}
                title={trimmed ? STATE_COPY["no-results"].title : STATE_COPY.empty.title}
                description={trimmed ? STATE_COPY["no-results"].description : STATE_COPY.empty.description}
                quote={trimmed ? STATE_COPY["no-results"].quote : STATE_COPY.empty.quote}
                quoteBy={trimmed ? STATE_COPY["no-results"].quoteBy : STATE_COPY.empty.quoteBy}
                action={
                  trimmed ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => setFilter("")}>
                      {STATE_COPY["no-results"].action}
                    </Button>
                  ) : undefined
                }
              />
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
