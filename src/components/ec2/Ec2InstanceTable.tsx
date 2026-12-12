import { useRef, type ReactNode } from "react";
import { VIRTUAL_LIST_THRESHOLD } from "@/components/layout/VirtualScrollList";
import { staggerStyle } from "@/lib/motion-tokens";
import {
  DataGrid,
  DataGridCell,
  DataGridHead,
  DataGridRow,
  DataGridScrollRegion,
  type DataGridColumn,
} from "@/components/ui/data-grid";

export interface Ec2InstanceRow {
  /** Configuration key is unique within a tenant; AWS instance IDs can repeat. */
  key: string;
  id: string;
  alias: string;
  type: string;
  state: string;
  ip: string;
  privateIp?: string;
}

interface Ec2InstanceTableProps {
  instances: Ec2InstanceRow[];
  renderActions: (row: Ec2InstanceRow) => ReactNode;
  renderStatus: (row: Ec2InstanceRow) => ReactNode;
  renderSshBinding?: (row: Ec2InstanceRow) => ReactNode;
}

export function Ec2InstanceTable({ instances, renderActions, renderStatus, renderSshBinding }: Ec2InstanceTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualize = instances.length > VIRTUAL_LIST_THRESHOLD;
  const columns: DataGridColumn<Ec2InstanceRow>[] = [
    {
      id: "alias",
      header: "别名",
      value: (row) => row.alias,
      sortable: true,
      size: 200,
      minSize: 120,
      pin: "start",
      cell: (row) => (
        <DataGridHead scope="row" className="text-foreground h-auto truncate p-2" title={row.alias}>
          {row.alias}
        </DataGridHead>
      ),
    },
    {
      id: "id",
      header: "实例 ID",
      value: (row) => row.id,
      sortable: true,
      size: 210,
      cell: (row) => (
        <DataGridCell className="text-muted-foreground truncate font-mono text-xs" title={row.id}>
          {row.id}
        </DataGridCell>
      ),
    },
    {
      id: "type",
      header: "类型",
      value: (row) => row.type,
      sortable: true,
      size: 150,
      cell: (row) => (
        <DataGridCell>
          <span className="bg-muted rounded-md px-2 py-0.5 font-mono text-xs">{row.type}</span>
        </DataGridCell>
      ),
    },
    {
      id: "state",
      header: "状态",
      value: (row) => row.state,
      sortable: true,
      size: 130,
      cell: (row) => <DataGridCell>{renderStatus(row)}</DataGridCell>,
    },
    {
      id: "ip",
      header: "IP",
      value: (row) => row.ip,
      sortable: true,
      size: 160,
      cell: (row) => <DataGridCell className="font-mono text-xs">{row.ip || "—"}</DataGridCell>,
    },
    ...(renderSshBinding
      ? [
          {
            id: "ssh",
            header: "SSH 绑定",
            size: 210,
            minSize: 160,
            cell: (row: Ec2InstanceRow) => <DataGridCell>{renderSshBinding(row)}</DataGridCell>,
          },
        ]
      : []),
    {
      id: "actions",
      header: "操作",
      size: 144,
      minSize: 120,
      pin: "end",
      cell: (row) => (
        <DataGridCell className="text-center">
          <div className="flex min-h-9 items-center justify-center">{renderActions(row)}</div>
        </DataGridCell>
      ),
    },
  ];
  return (
    <DataGridScrollRegion
      ref={scrollRef}
      label="EC2 实例列表，可键盘滚动"
      axis={virtualize ? "both" : "horizontal"}
      className={virtualize ? "max-h-[70dvh]" : undefined}
      focusable={instances.length > 0}
    >
      <DataGrid
        data={instances}
        columns={columns}
        getRowId={(row, index) => row.key || `${row.id}-${index}`}
        aria-label="EC2 实例列表"
        unwrapped
        resizable
        virtualize={virtualize}
        scrollRef={scrollRef}
        rowHeight={56}
        renderRow={(_row, index, cells) => (
          <DataGridRow
            className={virtualize ? "group" : "group stagger-item animate-fade-in-up motion-reduce:animate-none"}
            style={virtualize ? { height: 56 } : staggerStyle(index)}
          >
            {cells}
          </DataGridRow>
        )}
      />
    </DataGridScrollRegion>
  );
}
