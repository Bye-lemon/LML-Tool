import type { ResourceBranch } from "./resources";
import type { TraceResource } from "@/lib/generated/ipc-types";

export function resourceGraphPath(root: ResourceBranch, resourceId: string): ResourceBranch[] {
  if (root.resource?.id === resourceId) return [root];
  for (const child of root.children) {
    const path = resourceGraphPath(child, resourceId);
    if (path.length) return [root, ...path];
  }
  return [];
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
