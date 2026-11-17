import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataGrid, DataGridCell, DataGridHead, DataGridRow, DataGridScrollRegion } from "@/components/ui/data-grid";
import { notifyOperationError } from "@/lib/feedback";
import { openUrl } from "@/lib/tauri-commands";
import type { UpstreamGroup } from "@/pages/agent/skills/labels";

interface UpstreamTableProps {
  groups: UpstreamGroup[];
}

const COLUMN_COUNT = 5;

/** 一组合并同名上游的技能，按仓库聚合；子路径与许可取组内出现过的值。 */
export function UpstreamTable({ groups }: UpstreamTableProps) {
  function open(group: UpstreamGroup) {
    if (!group.url) return;
    void openUrl(group.url).catch((failure: unknown) => notifyOperationError("打开链接失败", failure));
  }

  return (
    <DataGridScrollRegion
      label="上游来源，可横向滚动"
      axis="horizontal"
      focusable={groups.length > 0}
      className="bg-card rounded-lg border"
    >
      <DataGrid
        unwrapped
        aria-label="上游来源"
        className="min-w-[44rem]"
        data={groups}
        getRowId={(group) => group.url ?? "local"}
        columns={[
          {
            id: "repository",
            header: "仓库",
            size: 240,
            cell: (group) => (
              <DataGridHead scope="row" className="h-auto px-2 py-2 font-normal">
                <span className="block truncate text-sm font-medium">{group.repository}</span>
                <span className="text-muted-foreground block truncate text-xs">
                  {group.skills.map((skill) => skill.name).join("、")}
                </span>
              </DataGridHead>
            ),
          },
          {
            id: "skills",
            header: "技能数",
            size: 80,
            cell: (group) => (
              <DataGridCell className="text-right font-mono text-xs tabular-nums">{group.skills.length}</DataGridCell>
            ),
          },
          {
            id: "license",
            header: "许可",
            size: 140,
            cell: (group) => (
              <DataGridCell
                className="text-muted-foreground max-w-[14rem] truncate text-xs"
                title={group.licenses.length > 0 ? group.licenses.join("、") : undefined}
              >
                {group.licenses.length > 0 ? group.licenses.join("、") : "—"}
              </DataGridCell>
            ),
          },
          {
            id: "path",
            header: "子路径",
            size: 200,
            cell: (group) => (
              <DataGridCell
                className="text-muted-foreground max-w-[16rem] truncate font-mono text-xs"
                title={group.paths.length > 0 ? group.paths.join("、") : undefined}
              >
                {group.paths.length > 0 ? group.paths.join("、") : group.url ? "仓库根" : "—"}
              </DataGridCell>
            ),
          },
          {
            id: "link",
            header: "外链",
            size: 64,
            cell: (group) => (
              <DataGridCell>
                {group.url ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`打开 ${group.repository}`}
                    title={group.url}
                    onClick={() => open(group)}
                  >
                    <ExternalLink className="size-4" />
                  </Button>
                ) : (
                  <span className="text-muted-foreground text-xs">—</span>
                )}
              </DataGridCell>
            ),
          },
        ]}
        afterRows={
          groups.length === 0 ? (
            <DataGridRow>
              <DataGridCell colSpan={COLUMN_COUNT} className="text-muted-foreground h-24 text-center text-sm">
                没有匹配的技能，请调整搜索。
              </DataGridCell>
            </DataGridRow>
          ) : null
        }
      />
    </DataGridScrollRegion>
  );
}
