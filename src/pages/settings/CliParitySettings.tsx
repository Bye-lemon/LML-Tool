import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { SettingsSection } from "@/components/settings/SettingsSection";
import {
  TableColumns,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableScrollRegion,
} from "@/components/ui/table";
import { CLI_PARITY_ROWS } from "@/lib/cli-parity";

export default function CliParitySettings() {
  return (
    <div>
      <ToolPageHead headingLevel={2} title="CLI 与 GUI 对照" />

      <SettingsSection title="命令对照表">
        <TableScrollRegion label="CLI 与 GUI 命令对照表，可横向滚动" axis="horizontal" className="rounded-lg border">
          <Table unwrapped aria-label="CLI 与 GUI 命令对照表">
            <TableColumns labels={["功能", "CLI", "GUI", "备注"]} />
            <TableBody>
              {CLI_PARITY_ROWS.map((row) => (
                <TableRow key={row.feature}>
                  <TableHead scope="row" className="text-foreground h-auto font-medium">
                    {row.feature}
                  </TableHead>
                  <TableCell className="font-mono text-xs">{row.cli}</TableCell>
                  <TableCell className="text-sm">{row.gui}</TableCell>
                  <TableCell className="text-muted-foreground text-xs">{row.notes ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScrollRegion>
      </SettingsSection>
    </div>
  );
}
