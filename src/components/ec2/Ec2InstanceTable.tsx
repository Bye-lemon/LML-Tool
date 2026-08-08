import { useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { VIRTUAL_LIST_THRESHOLD } from "@/components/layout/VirtualScrollList";
import { staggerStyle } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface Ec2InstanceRow {
  /** 配置中的机器键；同租户内唯一（实例 id 可能重复） */
  key: string;
  id: string;
  alias: string;
  type: string;
  state: string;
  ip: string;
}

const ROW_HEIGHT = 56;
const ACTIONS_COL_CLASS = "w-[7.5rem] text-center";

interface Ec2InstanceTableProps {
  instances: Ec2InstanceRow[];
  renderActions: (row: Ec2InstanceRow) => ReactNode;
  renderStatus: (row: Ec2InstanceRow) => ReactNode;
}

export function Ec2InstanceTable({ instances, renderActions, renderStatus }: Ec2InstanceTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualize = instances.length > VIRTUAL_LIST_THRESHOLD;

  const rowVirtualizer = useVirtualizer({
    count: instances.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    enabled: virtualize,
  });

  const renderRow = (row: Ec2InstanceRow, index?: number) => (
    <TableRow
      key={row.key || `${row.id}-${index ?? 0}`}
      className={cn("group", index !== undefined && "stagger-item animate-fade-in-up motion-reduce:animate-none")}
      style={index !== undefined ? staggerStyle(index) : undefined}
    >
      <TableCell className="max-w-[160px] truncate font-medium" title={row.alias}>
        {row.alias}
      </TableCell>
      <TableCell className="text-muted-foreground font-mono text-xs">{row.id}</TableCell>
      <TableCell>
        <span className="bg-muted rounded-md px-2 py-0.5 font-mono text-xs">{row.type}</span>
      </TableCell>
      <TableCell>{renderStatus(row)}</TableCell>
      <TableCell className="font-mono text-xs">{row.ip || "—"}</TableCell>
      <TableCell className={ACTIONS_COL_CLASS}>
        <div className="flex min-h-9 items-center justify-center">{renderActions(row)}</div>
      </TableCell>
    </TableRow>
  );

  const header = (
    <TableHeader className={virtualize ? "bg-card sticky top-0 z-10 shadow-sm" : undefined}>
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableHead>别名</TableHead>
        <TableHead>实例 ID</TableHead>
        <TableHead>类型</TableHead>
        <TableHead>状态</TableHead>
        <TableHead>IP</TableHead>
        <TableHead className={ACTIONS_COL_CLASS}>操作</TableHead>
      </TableRow>
    </TableHeader>
  );

  if (!virtualize) {
    return (
      <Table>
        {header}
        <TableBody>{instances.map((row, index) => renderRow(row, index))}</TableBody>
      </Table>
    );
  }

  const virtualItems = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0 ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end : 0;

  return (
    <div ref={scrollRef} className="max-h-[min(70dvh,640px)] overflow-auto">
      <Table>
        {header}
        <TableBody>
          {paddingTop > 0 ? (
            <TableRow aria-hidden="true" className="pointer-events-none border-0 hover:bg-transparent">
              <TableCell colSpan={6} className="p-0" style={{ height: paddingTop }} />
            </TableRow>
          ) : null}
          {virtualItems.map((virtualRow) => renderRow(instances[virtualRow.index]))}
          {paddingBottom > 0 ? (
            <TableRow aria-hidden="true" className="pointer-events-none border-0 hover:bg-transparent">
              <TableCell colSpan={6} className="p-0" style={{ height: paddingBottom }} />
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </div>
  );
}
