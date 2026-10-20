import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { SettingsSection } from "@/components/settings/SettingsSection";
import {
  DataGridColumns,
  DataGridCell,
  DataGridHead,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { CLI_PARITY_ROWS } from "@/lib/cli-parity";

export default function CliParitySettings() {
  return (
    <div>
      <ToolPageHead headingLevel={2} title="CLI 与 GUI 对照" />

      <SettingsSection title="命令对照表">
        <DataGridScrollRegion label="CLI 与 GUI 命令对照表，可横向滚动" axis="horizontal" className="rounded-lg border">
          <DataGridRecords
            unwrapped
            aria-label="CLI 与 GUI 命令对照表"
            records={CLI_PARITY_ROWS.map((row, __gridIndex) => {
              return {
                id: String(row.feature),
                cells: [
                  <DataGridHead scope="row" className="text-foreground h-auto font-medium">
                    {row.feature}
                  </DataGridHead>,
                  <DataGridCell className="font-mono text-xs">{row.cli}</DataGridCell>,
                  <DataGridCell className="text-sm">{row.gui}</DataGridCell>,
                  <DataGridCell className="text-muted-foreground text-xs">{row.notes ?? "—"}</DataGridCell>,
                ],
                renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
              };
            })}
            header={
              <>
                <DataGridColumns labels={["功能", "CLI", "GUI", "备注"]} />
              </>
            }
          />
        </DataGridScrollRegion>
      </SettingsSection>
    </div>
  );
}
