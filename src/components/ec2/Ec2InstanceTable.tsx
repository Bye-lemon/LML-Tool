import { useRef, type ReactNode } from "react";
import { useVirtualizerSnapshot } from "@/hooks/useVirtualizerSnapshot";
import { VIRTUAL_LIST_THRESHOLD } from "@/components/layout/VirtualScrollList";
import { staggerStyle } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableScrollRegion,
} from "@/components/ui/table";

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

  const rowVirtualizer = useVirtualizerSnapshot({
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
      <TableHead scope="row" className="text-foreground h-auto max-w-[160px] truncate p-2" title={row.alias}>
        {row.alias}
      </TableHead>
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
    <TableHeader className={virtualize ? "fluent-toolbar sticky top-0 z-10 shadow-sm" : undefined}>
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableHead scope="col">别名</TableHead>
        <TableHead scope="col">实例 ID</TableHead>
        <TableHead scope="col">类型</TableHead>
        <TableHead scope="col">状态</TableHead>
        <TableHead scope="col">IP</TableHead>
        <TableHead scope="col" className={ACTIONS_COL_CLASS}>
          操作
        </TableHead>
      </TableRow>
    </TableHeader>
  );

  if (!virtualize) {
    return (
      <TableScrollRegion
        ref={scrollRef}
        label="EC2 实例列表，可键盘滚动"
        axis="horizontal"
        focusable={instances.length > 0}
      >
        <Table unwrapped aria-label="EC2 实例列表">
          {header}
          <TableBody>{instances.map((row, index) => renderRow(row, index))}</TableBody>
        </Table>
      </TableScrollRegion>
    );
  }

  const virtualItems = rowVirtualizer.virtualItems;
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0 ? rowVirtualizer.totalSize - virtualItems[virtualItems.length - 1].end : 0;

  return (
    <TableScrollRegion
      ref={scrollRef}
      label="EC2 实例列表，可键盘滚动"
      className="max-h-[70dvh]"
      focusable={instances.length > 0}
    >
      <Table unwrapped aria-label="EC2 实例列表">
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
    </TableScrollRegion>
  );
}
