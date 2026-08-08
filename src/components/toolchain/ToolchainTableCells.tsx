import { dataTableLayout } from "@/components/layout/DataTableCard";
import { TableCell } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { MonospacePath } from "./display";
import { ToolchainPathBox } from "./ToolchainTable";

const monoCell = cn(dataTableLayout.cell, dataTableLayout.cellLeft, "min-w-0 max-w-0 align-top");

export function ToolchainPathTableCell({ value, className }: { value: string; className?: string }) {
  return (
    <TableCell className={cn(monoCell, "w-[50%]", className)}>
      <ToolchainPathBox>
        <MonospacePath value={value} />
      </ToolchainPathBox>
    </TableCell>
  );
}

export function ToolchainMonoTableCell({
  value,
  className,
  empty = "—",
  boxed = true,
  mode = "truncate",
}: {
  value?: string | null;
  className?: string;
  empty?: string;
  boxed?: boolean;
  mode?: "truncate" | "break";
}) {
  const text = value?.trim();

  if (!text) {
    return (
      <TableCell className={cn(dataTableLayout.cell, dataTableLayout.cellLeft, "align-top", className)}>
        <span className="text-muted-foreground text-xs">{empty}</span>
      </TableCell>
    );
  }

  return (
    <TableCell className={cn(monoCell, className)}>
      {boxed ? (
        <ToolchainPathBox>
          <MonospacePath value={text} mode={mode} />
        </ToolchainPathBox>
      ) : (
        <MonospacePath value={text} mode={mode} />
      )}
    </TableCell>
  );
}
