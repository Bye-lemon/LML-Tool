import { cn } from "@/lib/utils";
import { directionMeta } from "@/lib/port-forward";
import type { TunnelDirection } from "@/types/port-forward";

interface MappingCardProps {
  direction: TunnelDirection;
  hostAlias: string;
  listenAddress: string;
  listenPort: number;
  targetHost: string;
  targetPort: number;
}

/** 一眼看清哪一端在监听：入口端带主色描边，另一端是服务。 */
export function MappingCard({
  direction,
  hostAlias,
  listenAddress,
  listenPort,
  targetHost,
  targetPort,
}: MappingCardProps) {
  const meta = directionMeta(direction);
  const listenerLocal = direction === "L";
  const localAddress = listenerLocal ? `${listenAddress}:${listenPort}` : `${targetHost}:${targetPort}`;
  const serverAddress = listenerLocal ? `${targetHost}:${targetPort}` : `${listenAddress}:${listenPort}`;

  return (
    <div className="border-border bg-muted/40 grid items-center gap-2 rounded-md border p-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <Endpoint
        role={listenerLocal ? "入口 · 监听" : "服务 · 目标"}
        where="本机"
        address={localAddress}
        listener={listenerLocal}
      />
      <div className="text-muted-foreground flex items-center gap-2 sm:flex-col sm:gap-1">
        <span className="border-border hidden w-8 border-t border-dashed sm:block" aria-hidden />
        <span className="border-border bg-card rounded-full border px-2 py-0.5 font-mono text-[10px] whitespace-nowrap">
          SSH · {hostAlias || "未选主机"}
        </span>
        <span className="border-border hidden w-8 border-t border-dashed sm:block" aria-hidden />
      </div>
      <Endpoint
        role={listenerLocal ? "服务 · 目标" : "入口 · 监听"}
        where="服务器"
        address={serverAddress}
        listener={!listenerLocal}
      />
      <span className="sr-only">
        {meta.label}：由{meta.listenerSide}监听，转发到{meta.targetSide}。
      </span>
    </div>
  );
}

function Endpoint({
  role,
  where,
  address,
  listener,
}: {
  role: string;
  where: string;
  address: string;
  listener: boolean;
}) {
  return (
    <div
      className={cn(
        "bg-card flex min-w-0 flex-col gap-0.5 rounded-md border px-2.5 py-2",
        listener ? "border-primary/60" : "border-border",
      )}
    >
      <span
        className={cn(
          "flex items-center gap-1.5 text-[10px] tracking-wide",
          listener ? "text-primary" : "text-muted-foreground",
        )}
      >
        <span className={cn("size-1.5 rounded-full", listener ? "bg-primary" : "bg-text-disabled")} aria-hidden />
        {role}
      </span>
      <span className="font-mono text-[13px] font-semibold tracking-tight break-all tabular-nums">
        {address || "—"}
      </span>
      <span className="text-muted-foreground text-[11px]">{where}</span>
    </div>
  );
}
