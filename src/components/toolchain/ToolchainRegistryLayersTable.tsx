import { Badge } from "@/components/ui/badge";
import type { RegistryLayerDto } from "@/types/toolchain";
import { MonospacePath } from "./display";
import { ToolchainMonoTableCell } from "./ToolchainTableCells";
import {
  TableBody,
  TableHeader,
  ToolchainEmptyState,
  ToolchainPathBox,
  ToolchainTable,
  ToolchainTableCell,
  ToolchainTableHead,
  ToolchainTableHeaderRow,
  ToolchainTableRow,
} from "./ToolchainTable";

type ToolchainRegistryLayersTableProps = {
  layers: RegistryLayerDto[];
  effectiveLabel?: string;
  effectiveValue?: string | null;
  effectiveEmpty?: string;
  emptyLayers?: string;
};

export function ToolchainEffectiveValue({
  label,
  value,
  empty = "未设置 / 使用默认",
}: {
  label: string;
  value?: string | null;
  empty?: string;
}) {
  const text = value?.trim();

  return (
    <div className="border-border/50 bg-muted/15 border-b px-5 py-3">
      <span className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">{label}</span>
      <div className="mt-2">
        <ToolchainPathBox>
          <MonospacePath value={text || empty} muted={!text} />
        </ToolchainPathBox>
      </div>
    </div>
  );
}

export function ToolchainRegistryLayersTable({
  layers,
  effectiveLabel,
  effectiveValue,
  effectiveEmpty,
  emptyLayers = "暂无分层溯源数据",
}: ToolchainRegistryLayersTableProps) {
  return (
    <>
      {effectiveLabel ? (
        <ToolchainEffectiveValue label={effectiveLabel} value={effectiveValue} empty={effectiveEmpty} />
      ) : null}
      {layers.length > 0 ? (
        <ToolchainTable>
          <TableHeader>
            <ToolchainTableHeaderRow>
              <ToolchainTableHead className="w-14">优先级</ToolchainTableHead>
              <ToolchainTableHead align="left" className="w-[32%]">
                来源
              </ToolchainTableHead>
              <ToolchainTableHead align="left">值</ToolchainTableHead>
              <ToolchainTableHead align="left" className="hidden w-[30%] md:table-cell">
                路径
              </ToolchainTableHead>
            </ToolchainTableHeaderRow>
          </TableHeader>
          <TableBody>
            {layers.map((layer, index) => (
              <ToolchainTableRow
                key={`${layer.source}-${layer.priority}-${layer.path ?? layer.value}`}
                staggerIndex={index}
              >
                <ToolchainTableCell>
                  <Badge variant="outline" className="font-mono text-[10px] tabular-nums">
                    {layer.priority}
                  </Badge>
                </ToolchainTableCell>
                <ToolchainTableCell align="left" className="text-sm leading-snug font-medium break-words">
                  {layer.source}
                </ToolchainTableCell>
                <ToolchainMonoTableCell value={layer.value} mode="break" />
                <ToolchainMonoTableCell value={layer.path} className="hidden md:table-cell" mode="break" />
              </ToolchainTableRow>
            ))}
          </TableBody>
        </ToolchainTable>
      ) : (
        <ToolchainEmptyState message={emptyLayers} />
      )}
    </>
  );
}
