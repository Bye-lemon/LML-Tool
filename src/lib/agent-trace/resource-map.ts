import type { TraceResource } from "@/lib/generated/ipc-types";
import { cluster, hierarchy } from "d3-hierarchy";
import type { ResourceBranch } from "./resources";
import { resourceCallRelations, resourceGraphPath } from "./resource-graph";

export const RESOURCE_MAP_LIMIT = 250;
export const RESOURCE_MAP_BATCH = 12;
export interface MapItem {
  branch: ResourceBranch;
  parentId: string | null;
  shown: number;
  depth: number;
}

/** The G6 renderer consumes this projection; the replay cursor never changes topology. */
export function projectResourceMap(root: ResourceBranch, expanded: Record<string, number>, focusId?: string | null) {
  const focusPath = focusId ? resourceGraphPath(root, focusId) : [];
  const required = new Set(focusPath.map((branch) => branch.id));
  const items: MapItem[] = [];
  let limited = false;
  function visit(branch: ResourceBranch, parentId: string | null, depth: number) {
    // Reserve capacity for the focused path, even in a wide tree.
    if (items.length >= RESOURCE_MAP_LIMIT - required.size && !required.has(branch.id)) {
      limited = true;
      return;
    }
    required.delete(branch.id);
    const item: MapItem = { branch, parentId, depth, shown: 0 };
    items.push(item);
    const amount = expanded[branch.id] ?? (depth < 2 ? RESOURCE_MAP_BATCH : 0);
    for (const [index, child] of branch.children.entries()) {
      if (index < amount || required.has(child.id)) {
        const before = items.length;
        visit(child, branch.id, depth + 1);
        if (items.length > before) item.shown++;
      }
    }
  }
  visit(root, null, 0);
  return { items, limited };
}

export function mapCallEdges(
  items: MapItem[],
  resources: TraceResource[],
  live: TraceResource[],
  selectedId: string | null,
  all: boolean,
) {
  const visible = new Map(
    items.flatMap(({ branch }) => (branch.resource ? [[branch.resource.id, branch.id] as const] : [])),
  );
  const liveLines = new Map(
    live.map((resource) => [resource.id, new Set(resource.touches.map((touch) => touch.line))]),
  );
  const edges = resourceCallRelations(resources).flatMap((relation) => {
    const source = visible.get(relation.source);
    const target = visible.get(relation.target);
    const calls = relation.lines.filter((line) => liveLines.get(relation.target)?.has(line)).length;
    if (!source || !target || !calls || (!all && selectedId !== relation.source && selectedId !== relation.target))
      return [];
    return [{ id: JSON.stringify([source, target]), source, target, calls }];
  });
  return { edges: edges.slice(0, 120), limited: edges.length > 120 };
}

/** Radial positions use only ownership edges, never transient call links or replay counts. */
export function resourceMapRadialPositions(items: MapItem[]): Record<string, { x: number; y: number }> {
  type Branch = { item: MapItem; children: Branch[] };
  const nodes = new Map(items.map((item) => [item.branch.id, { item, children: [] } as Branch]));
  for (const node of nodes.values()) if (node.item.parentId) nodes.get(node.item.parentId)?.children.push(node);
  const root = [...nodes.values()].find((node) => !node.item.parentId);
  if (!root) return {};
  const tree = hierarchy(root, (node) => node.children);
  const radius = Math.max(360, tree.height * 240, (tree.leaves().length * 240) / (2 * Math.PI));
  const placed = cluster<Branch>().size([2 * Math.PI, radius])(tree);
  return Object.fromEntries(
    placed.descendants().map((node) => {
      const angle = node.x - Math.PI / 2;
      return [node.data.item.branch.id, { x: Math.cos(angle) * node.y, y: Math.sin(angle) * node.y }];
    }),
  );
}

export interface ResourceMapRendererProps {
  layoutMode: "structured" | "radial";
  expansionFocus?: { branchId: string; nonce: number } | null;
  items: MapItem[];
  calls: ReturnType<typeof mapCallEdges>["edges"];
  counts: Map<string, number>;
  currentCounts: Map<string, number>;
  selectedId: string | null;
  selectedBranchId?: string | null;
  focus: { resourceId: string; nonce: number } | null;
  onChoose: (branch: ResourceBranch) => void;
  onExpand: (item: MapItem) => void;
  onInteract: () => void;
}
