import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CLI_PARITY_ROWS } from "@/lib/cli-parity";

export default function CliParitySettings() {
  return (
    <div>
      <ToolPageHead
        kicker="系统"
        title="CLI 与 GUI 对照"
        lead="同一套 Rust 后端同时服务 CLI 与桌面 GUI；下表标注能力是否对齐。"
      />

      <SettingsSection title="命令对照表">
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>功能</TableHead>
                <TableHead>CLI</TableHead>
                <TableHead>GUI</TableHead>
                <TableHead>备注</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {CLI_PARITY_ROWS.map((row) => (
                <TableRow key={row.feature}>
                  <TableCell className="font-medium">{row.feature}</TableCell>
                  <TableCell className="font-mono text-xs">{row.cli}</TableCell>
                  <TableCell className="text-sm">{row.gui}</TableCell>
                  <TableCell className="text-muted-foreground text-xs">{row.notes ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </SettingsSection>
    </div>
  );
}
