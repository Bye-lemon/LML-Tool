import type { GraphData } from "@antv/g6";
import type { G6Palette } from "@/components/graphs/g6-theme";
import { peResolutionLabels, type PeDependencyEdge, type PeModule } from "./pe-dependencies";

export function dllStatusColor(resolution: PeModule["resolution"], colors: G6Palette) {
  if (resolution === "root") return colors.active;
  if (resolution === "missing" || resolution === "api-set-host-missing" || resolution === "invalid-pe")
    return colors.danger;
  if (resolution === "architecture-mismatch" || resolution === "missing-symbols") return colors.warning;
  return colors.line;
}

export function dllEdgeLabel(edge: PeDependencyEdge) {
  const resolved =
    edge.resolvedAs && edge.resolvedAs.toLowerCase() !== edge.library.toLowerCase() ? ` → ${edge.resolvedAs}` : "";
  const kind = edge.kind === "forwarder" ? " · 转发" : edge.kind === "delayImport" ? " · 延迟" : "";
  return `${edge.library}${resolved}${kind}`;
}

export function dllGraphData(
  modules: PeModule[],
  edges: PeDependencyEdge[],
  visibleIds: Set<string>,
  selectedId: string | null,
  colors: G6Palette,
): GraphData {
  const ids = new Set(modules.filter((module) => visibleIds.has(module.id)).map((module) => module.id));
  return {
    nodes: modules
      .filter((module) => ids.has(module.id))
      .map((module) => ({
        id: module.id,
        data: {
          name: module.name,
          path: module.path,
          resolution: module.resolution,
          architecture: module.architecture,
          missingSymbols: module.missingSymbols,
        },
        style: {
          size: [232, module.missingSymbols.length ? 94 : 76],
          labelText: `${module.name}\n${peResolutionLabels[module.resolution]} · ${module.architecture ?? "未知架构"}${module.missingSymbols.length ? `\n缺少 ${module.missingSymbols.length} 个符号` : ""}`,
          labelFill: colors.text,
          fill: colors.fill,
          stroke: module.id === selectedId ? colors.active : dllStatusColor(module.resolution, colors),
          lineWidth: module.id === selectedId ? 3 : 1.5,
        },
      })),
    edges: edges
      .filter((edge) => ids.has(edge.sourceId) && ids.has(edge.targetId))
      .map((edge) => ({
        id: edge.id,
        source: edge.sourceId,
        target: edge.targetId,
        data: { library: edge.library, resolvedAs: edge.resolvedAs, kind: edge.kind, resolution: edge.resolution },
        style: {
          labelText: dllEdgeLabel(edge),
          labelFill: colors.muted,
          labelBackground: true,
          labelBackgroundFill: colors.fill,
          labelFontSize: 11,
          stroke:
            dllStatusColor(edge.resolution, colors) === colors.line
              ? colors.muted
              : dllStatusColor(edge.resolution, colors),
          endArrow: true,
          lineDash: edge.kind === "forwarder" ? [5, 4] : undefined,
        },
      })),
  };
}

/** Styling and filtering do not invalidate the full-graph layout. */
export function dllLayoutKey(modules: PeModule[], edges: PeDependencyEdge[]) {
  return JSON.stringify([
    modules.map((module) => [module.id, module.missingSymbols.length ? 94 : 76]),
    edges.map((edge) => [edge.id, edge.sourceId, edge.targetId]),
  ]);
}
