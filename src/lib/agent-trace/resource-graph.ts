import { cluster, hierarchy } from "d3-hierarchy";
import type { ResourceBranch } from "./resources";
import type { TraceResource } from "@/lib/generated/ipc-types";

export const RESOURCE_GRAPH_LIMIT = 250;
export interface ResourceGraphItem {
  branch: ResourceBranch;
  parentId: string | null;
  depth: number;
  angle: number;
  x: number;
  y: number;
  children: ResourceGraphItem[];
}

/** Layout uses full-scope structure only. Replay counts never affect positions. */
export function resourceGraphLayout(root: ResourceBranch, page: number, expanded: Record<string, number>) {
  const items: ResourceGraphItem[] = [];
  let limited = false;
  function collect(branch: ResourceBranch, parentId: string | null, depth: number): ResourceGraphItem {
    const item: ResourceGraphItem = { branch, parentId, depth, angle: 0, x: 0, y: 0, children: [] };
    items.push(item);
    const children =
      depth === 0
        ? branch.children.slice(page * 12, (page + 1) * 12)
        : branch.children.slice(0, expanded[branch.id] ?? (depth === 1 ? 5 : 3));
    for (const child of children) {
      if (items.length >= RESOURCE_GRAPH_LIMIT) {
        limited = true;
        break;
      }
      item.children.push(collect(child, branch.id, depth + 1));
    }
    return item;
  }
  const tree = collect(root, null, 0);
  const hierarchyRoot = hierarchy(tree, (item) => item.children);
  const leaves = hierarchyRoot.leaves();
  const radius = Math.max(260, hierarchyRoot.height * 70, (leaves.length * 30) / (2 * Math.PI));
  const layout = cluster<ResourceGraphItem>()
    .size([360, radius])
    .separation((a, b) => (a.parent === b.parent ? 1 : 1.6))(hierarchyRoot);
  for (const node of layout.descendants()) {
    const item = node.data;
    item.angle = node.x - 90;
    item.x = Math.cos((item.angle * Math.PI) / 180) * node.y;
    item.y = Math.sin((item.angle * Math.PI) / 180) * node.y;
  }
  return { items, limited };
}

export function resourceGraphPath(root: ResourceBranch, resourceId: string): ResourceBranch[] {
  if (root.resource?.id === resourceId) return [root];
  for (const child of root.children) {
    const path = resourceGraphPath(child, resourceId);
    if (path.length) return [root, ...path];
  }
  return [];
}

/** A symmetric frame keeps the root centered and reserves room for radial labels. */
export function resourceGraphFrame(
  items: ResourceGraphItem[],
  positions: Record<string, { x: number; y: number }> = {},
) {
  let extent = 120;
  for (const item of items) {
    const half = item.depth === 0 ? 50 : 14;
    const moved = positions[item.branch.id];
    const x = moved ? moved.x + half : item.x;
    const y = moved ? moved.y + half : item.y;
    const label = item.branch.label.slice(0, 23);
    const labelWidth = [...label].reduce((width, character) => width + (character.charCodeAt(0) > 255 ? 14 : 8), 0);
    extent = Math.max(extent, Math.hypot(x, y) + (item.depth === 0 ? 60 : labelWidth + 48));
  }
  return { x: -extent, y: -extent, width: extent * 2, height: extent * 2 };
}

/** Only join resources when their recorded source line identifies the same tool call. */
export function resourceCallRelations(resources: TraceResource[]) {
  const toolByCall = new Map<string, Set<string>>();
  for (const resource of resources) {
    if (resource.kind !== "tool") continue;
    for (const touch of resource.touches) {
      const key = JSON.stringify([touch.line, touch.tool]);
      const tools = toolByCall.get(key) ?? new Set<string>();
      tools.add(resource.id);
      toolByCall.set(key, tools);
    }
  }
  const relations: { source: string; target: string; lines: number[] }[] = [];
  for (const resource of resources) {
    if (resource.kind === "tool") continue;
    const linked = new Map<string, Set<number>>();
    for (const touch of resource.touches) {
      for (const source of toolByCall.get(JSON.stringify([touch.line, touch.tool])) ?? []) {
        const lines = linked.get(source) ?? new Set<number>();
        lines.add(touch.line);
        linked.set(source, lines);
      }
    }
    for (const [source, lines] of linked) relations.push({ source, target: resource.id, lines: [...lines] });
  }
  return relations;
}

export function resourceCurve(source: { x: number; y: number }, target: { x: number; y: number }, network = false) {
  const sourceRadius = Math.hypot(source.x, source.y);
  const targetRadius = Math.hypot(target.x, target.y);
  const middle = (sourceRadius + targetRadius) / 2;
  const sourceScale = network ? 0.28 : sourceRadius ? middle / sourceRadius : 0;
  const targetScale = network ? 0.28 : targetRadius ? middle / targetRadius : 0;
  return `M${source.x},${source.y} C${source.x * sourceScale},${source.y * sourceScale} ${target.x * targetScale},${target.y * targetScale} ${target.x},${target.y}`;
}
