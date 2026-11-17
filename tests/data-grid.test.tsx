import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DataGrid,
  DataGridRecords,
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  type DataGridColumn,
} from "@/components/ui/data-grid";
import { Ec2InstanceTable, type Ec2InstanceRow } from "@/components/ec2/Ec2InstanceTable";

afterEach(cleanup);

describe("DataGrid reporting migration", () => {
  it("keeps row headers, keyed rows, and current action callbacks after refresh", () => {
    const action = vi.fn();
    const report = (label: string, busy: boolean) => (
      <DataGridRecords
        aria-label="结果"
        unwrapped
        header={
          <DataGridHeader>
            <DataGridRow>
              <DataGridHead scope="col">名称</DataGridHead>
              <DataGridHead scope="col">操作</DataGridHead>
            </DataGridRow>
          </DataGridHeader>
        }
        records={[
          {
            id: "same-id",
            cells: [
              <DataGridHead scope="row" key="name">
                {label}
              </DataGridHead>,
              <DataGridCell key="action">
                <button disabled={busy} onClick={() => action(label)}>
                  操作 {label}
                </button>
              </DataGridCell>,
            ],
            renderRow: (cells) => <DataGridRow data-state={busy ? "selected" : undefined}>{cells}</DataGridRow>,
          },
        ]}
      />
    );
    const { rerender } = render(report("原记录", false));
    fireEvent.click(screen.getByRole("button", { name: "操作 原记录" }));
    expect(action).toHaveBeenLastCalledWith("原记录");
    rerender(report("更新后", true));
    expect(screen.queryByText("原记录")).not.toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: "更新后" })).toHaveAttribute("scope", "row");
    expect(screen.getByRole("button", { name: "操作 更新后" })).toBeDisabled();
    rerender(report("更新后", false));
    fireEvent.click(screen.getByRole("button", { name: "操作 更新后" }));
    expect(action).toHaveBeenLastCalledWith("更新后");
  });

  it("handles empty results and changing matrix dimensions without losing spans", () => {
    const { rerender } = render(
      <DataGridRecords
        records={[]}
        unwrapped
        afterRows={
          <DataGridRow>
            <DataGridCell colSpan={3}>没有匹配</DataGridCell>
          </DataGridRow>
        }
      />,
    );
    expect(screen.getByText("没有匹配")).toHaveAttribute("colspan", "3");
    rerender(
      <DataGridRecords
        unwrapped
        records={[{ id: "a", cells: [1, 2, 3].map((n) => <DataGridCell key={n}>{n}</DataGridCell>) }]}
      />,
    );
    expect(screen.getAllByRole("cell")).toHaveLength(3);
    rerender(
      <DataGridRecords unwrapped records={[{ id: "b", cells: [<DataGridCell key="value">4</DataGridCell>] }]} />,
    );
    expect(screen.getAllByRole("cell")).toHaveLength(1);
    expect(screen.getByRole("cell")).toHaveTextContent("4");
  });

  it("sorts raw numeric values and updates resize values through subscribed state", async () => {
    const columns: DataGridColumn<{ id: string; value: number }>[] = [
      {
        id: "value",
        header: "数值",
        numeric: true,
        value: (row) => row.value,
        sortable: true,
        size: 150,
        cell: (row) => <DataGridCell>{row.value}</DataGridCell>,
      },
    ];
    render(
      <DataGrid
        unwrapped
        data={[
          { id: "a", value: 2 },
          { id: "b", value: 10 },
        ]}
        columns={columns}
        getRowId={(row) => row.id}
        resizable
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "数值" }));
    await waitFor(() => expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["10", "2"]));
    fireEvent.click(screen.getByRole("button", { name: "数值" }));
    await waitFor(() => expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["2", "10"]));
    expect(screen.getByRole("columnheader", { name: "数值" })).toHaveAttribute("scope", "col");
    const separator = screen.getByRole("slider", { name: "调整数值列宽" });
    fireEvent.keyDown(separator, { key: "ArrowRight" });
    await waitFor(() => expect(separator).toHaveAttribute("aria-valuenow", "166"));
    fireEvent.doubleClick(separator);
    await waitFor(() => expect(separator).toHaveAttribute("aria-valuenow", "150"));
  });
});

describe("EC2 DataGrid interactions", () => {
  const instances: Ec2InstanceRow[] = [
    { key: "second", id: "i-shared", alias: "Beta", type: "t3.small", state: "stopped", ip: "" },
    { key: "first", id: "i-shared", alias: "Alpha", type: "t3.micro", state: "running", ip: "1.2.3.4" },
  ];
  it("preserves configuration identities, action targets, and parent busy state after sorting", async () => {
    const action = vi.fn();
    const view = (busy: boolean) => (
      <Ec2InstanceTable
        instances={instances}
        renderStatus={(row) => <span>{row.state}</span>}
        renderActions={(row) => (
          <button disabled={busy} onClick={() => action(row.key)}>
            操作 {row.alias}
          </button>
        )}
      />
    );
    const { rerender } = render(view(false));
    fireEvent.click(screen.getByRole("button", { name: "别名" }));
    const table = screen.getByRole("table", { name: "EC2 实例列表" });
    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole("rowheader")
          .map((cell) => cell.textContent),
      ).toEqual(["Alpha", "Beta"]),
    );
    fireEvent.click(screen.getByRole("button", { name: "操作 Alpha" }));
    expect(action).toHaveBeenLastCalledWith("first");
    rerender(view(true));
    expect(screen.getByRole("button", { name: "操作 Alpha" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "操作 Beta" })).toBeDisabled();
    expect(within(table).getAllByRole("rowheader")[0]).toHaveStyle({ position: "sticky", insetInlineStart: "0px" });
  });
});
