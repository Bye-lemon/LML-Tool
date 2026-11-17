import type { ReactNode } from "react";
import {
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRecords,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RegistryTarget, SkillInfo } from "@/lib/skill-registry/api";
import {
  CLASS_LABELS,
  LINK_STATE_LABELS,
  LINK_STATE_VARIANTS,
  formatBytes,
  issueTotal,
  linkStateOf,
  sourceOrigin,
  targetLabel,
} from "@/pages/agent/skills/labels";

interface SkillTableProps {
  skills: SkillInfo[];
  targets: RegistryTarget[];
  onSelect: (name: string) => void;
}

export function SkillTable({ skills, targets, onSelect }: SkillTableProps) {
  const columnCount = 4 + targets.length + 1;
  const records = skills.map((skill) => {
    const origin = sourceOrigin(skill);
    const issueCount = issueTotal(skill);
    return {
      // 同名技能可能分别落在 own 与 vendor，key 必须带档位。
      id: `${skill.class}/${skill.name}`,
      cells: [
        <DataGridHead scope="row" className="h-auto px-2 py-2 font-normal">
          <Button
            type="button"
            variant="ghost"
            size="bare"
            className="max-w-[18rem] justify-start truncate font-medium"
            title={skill.description || skill.name}
            onClick={() => onSelect(skill.name)}
          >
            {skill.name}
          </Button>
        </DataGridHead>,
        <DataGridCell>
          <Badge variant="outline">{CLASS_LABELS[skill.class]}</Badge>
        </DataGridCell>,
        <DataGridCell
          className="text-muted-foreground max-w-[14rem] truncate text-xs"
          title={skill.source?.url ?? skill.path}
        >
          {origin}
        </DataGridCell>,
        <DataGridCell className="text-right font-mono text-xs tabular-nums">{formatBytes(skill.bytes)}</DataGridCell>,
        ...targets.map((target) => {
          const state = linkStateOf(skill, target.id);
          return (
            <DataGridCell>
              <Badge variant={LINK_STATE_VARIANTS[state]}>{LINK_STATE_LABELS[state]}</Badge>
            </DataGridCell>
          );
        }),
        <DataGridCell
          className={
            issueCount > 0
              ? "text-warning text-right font-mono text-xs tabular-nums"
              : "text-muted-foreground text-right font-mono text-xs tabular-nums"
          }
        >
          {issueCount > 0 ? issueCount : "—"}
        </DataGridCell>,
      ],
      renderRow: (cells: ReactNode) => (
        <DataGridRow className="hover:bg-muted/40 cursor-pointer" onClick={() => onSelect(skill.name)}>
          {cells}
        </DataGridRow>
      ),
    };
  });

  return (
    <DataGridScrollRegion
      label="技能清单，可横向滚动"
      axis="horizontal"
      focusable={skills.length > 0}
      className="bg-card rounded-lg border"
    >
      <DataGridRecords
        unwrapped
        aria-label="技能清单"
        className="min-w-[54rem]"
        records={records}
        header={
          <DataGridHeader>
            <DataGridRow>
              <DataGridHead scope="col">名称</DataGridHead>
              <DataGridHead scope="col">档位</DataGridHead>
              <DataGridHead scope="col">来源</DataGridHead>
              <DataGridHead scope="col" className="text-right">
                体积
              </DataGridHead>
              {targets.map((target) => (
                <DataGridHead key={target.id} scope="col">
                  {targetLabel(target.id, targets)}
                </DataGridHead>
              ))}
              <DataGridHead scope="col" className="text-right">
                问题
              </DataGridHead>
            </DataGridRow>
          </DataGridHeader>
        }
        afterRows={
          skills.length === 0 ? (
            <DataGridRow>
              <DataGridCell colSpan={columnCount} className="text-muted-foreground h-24 text-center text-sm">
                没有匹配的技能，请调整搜索或筛选。
              </DataGridCell>
            </DataGridRow>
          ) : null
        }
      />
    </DataGridScrollRegion>
  );
}
