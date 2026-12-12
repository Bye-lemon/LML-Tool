import { cn } from "@/lib/utils";
import { directionMeta, STATUS_META } from "@/lib/port-forward";
import type { PortForwardTunnel, TunnelTab } from "@/types/port-forward";

interface TunnelListProps {
  items: PortForwardTunnel[];
  selectedId: string | null;
  tab: TunnelTab;
  onSelect: (id: string) => void;
  emptyAction?: React.ReactNode;
}

export function TunnelList({ items, selectedId, tab, onSelect, emptyAction }: TunnelListProps) {
  if (!items.length) {
    const isTemp = tab === "T";
    return (
      <div
        className={cn("px-3 py-8 text-center", isTemp && "border-border bg-muted/30 rounded-md border border-dashed")}
      >
        <p className="text-[13px] font-medium">{isTemp ? "还没有临时隧道" : "还没有隧道"}</p>
        <p className="text-muted-foreground mt-1 text-xs leading-5">
          {isTemp
            ? "临时隧道只在本次运行有效，关闭应用就消失。"
            : tab === "L"
              ? "把服务器上跑着的端口接到本机。"
              : "把本机跑着的端口挂到服务器上。"}
        </p>
        {emptyAction && <div className="mt-3">{emptyAction}</div>}
      </div>
    );
  }

  return (
    <ul className="space-y-0.5" aria-label="隧道列表">
      {items.map((tunnel) => {
        const status = STATUS_META[tunnel.status];
        const selected = tunnel.id === selectedId;
        return (
          <li key={tunnel.id}>
            <button
              type="button"
              onClick={() => onSelect(tunnel.id)}
              aria-current={selected ? "true" : undefined}
              className={cn(
                "hover:bg-muted/60 focus-windows flex w-full items-start gap-2 rounded-md border-l-2 border-transparent px-2 py-2 text-left transition-colors focus-visible:outline-none",
                selected && "bg-accent border-l-primary hover:bg-accent",
              )}
            >
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", status.dot)} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] leading-5 font-medium">{tunnel.name}</span>
                  <span className="border-border text-muted-foreground shrink-0 rounded border px-1 font-mono text-[10px] leading-4">
                    {directionMeta(tunnel.direction).flag}
                  </span>
                  {tunnel.ephemeral && (
                    <span className="border-primary/40 bg-primary/10 text-primary shrink-0 rounded border px-1 font-mono text-[10px] leading-4">
                      临时
                    </span>
                  )}
                </span>
                <span className="text-muted-foreground block truncate font-mono text-[11px] leading-4 tabular-nums">
                  {tunnel.listenAddress}:{tunnel.listenPort} → {tunnel.targetHost}:{tunnel.targetPort}
                </span>
                <span className="text-muted-foreground block truncate text-[11px] leading-4">
                  {tunnel.hostAlias} · {status.label}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
