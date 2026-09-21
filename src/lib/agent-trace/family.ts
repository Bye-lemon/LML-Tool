import type { TraceFamily } from "@/lib/generated/ipc-types";

export function familyLayout(family: TraceFamily) {
  const parent = new Map(family.edges.filter((e) => e.kind === "parent").map((e) => [e.to, e.from]));
  const ids = new Set(family.nodes.map((n) => n.session.id));
  const depth = (id: string) => {
    const seen = new Set([id]);
    let level = 0;
    let next = parent.get(id);
    while (next && ids.has(next) && !seen.has(next)) {
      seen.add(next);
      level++;
      next = parent.get(next);
    }
    return level;
  };
  return family.nodes.map((node, index) => ({
    node,
    index,
    depth: depth(node.session.id),
    x: 24 + depth(node.session.id) * 250,
    y: 28 + index * 96,
  }));
}
export function activeAgents(family: TraceFamily, time: number) {
  return family.nodes.filter((n) => n.intervals.some((i) => time >= i.start && time < i.end));
}
