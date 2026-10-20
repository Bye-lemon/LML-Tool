import type { TraceResource } from "@/lib/generated/ipc-types";

export const resourceKinds: Record<string, string> = {
  file: "文件与目录",
  tool: "工具",
  mcp: "MCP",
  command: "命令",
  web: "网站",
  agent: "Agent 调用",
  skill: "Skill",
};
export const resourceOperations: Record<string, string> = {
  read: "读取",
  write: "写入",
  search: "搜索",
  reference: "引用",
  call: "调用",
};
export interface ResourceBranch {
  id: string;
  label: string;
  kind: string;
  count: number;
  children: ResourceBranch[];
  resource?: TraceResource;
}

/** A resource can be a directory target and also have children. Keep its own facts. */
export function resourceTree(resources: TraceResource[], project: string): ResourceBranch {
  const root: ResourceBranch = { id: "root", label: "当前范围", kind: "root", count: 0, children: [] };
  const prefix = project.replaceAll("\\", "/").replace(/\/$/, "");
  for (const resource of resources) {
    let parent = root;
    let parts = [resourceKinds[resource.kind] ?? resource.kind, resource.label];
    if (resource.kind === "file") {
      const path = resource.label.replaceAll("\\", "/");
      const inProject = prefix && path.toLowerCase().startsWith(prefix.toLowerCase() + "/");
      parts = [resourceKinds.file, ...(inProject ? path.slice(prefix.length + 1) : path).split("/").filter(Boolean)];
      if (!inProject && /^(?:[a-z]:|\/)/i.test(path)) parts.splice(1, 0, "外部路径");
      if (!/^(?:[a-z]:|\/)/i.test(path)) parts.splice(1, 0, "未解析相对路径");
    }
    root.count += resource.calls;
    for (const [i, label] of parts.entries()) {
      const id = `${parent.id}/${resource.kind}:${label}`;
      let child = parent.children.find((n) => n.id === id);
      if (!child) {
        child = { id, label, kind: resource.kind, count: 0, children: [] };
        parent.children.push(child);
      }
      child.count += resource.calls;
      if (i === parts.length - 1) child.resource = resource;
      parent = child;
    }
  }
  const sort = (node: ResourceBranch) => {
    node.children.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    node.children.forEach(sort);
  };
  sort(root);
  return root;
}

export function findResourceBranch(root: ResourceBranch, id: string): ResourceBranch[] {
  if (root.id === id) return [root];
  for (const child of root.children) {
    const path = findResourceBranch(child, id);
    if (path.length) return [root, ...path];
  }
  return [];
}

export function resourceBranchCounts(root: ResourceBranch, resources: TraceResource[]): Map<string, number> {
  const calls = new Map(resources.map((r) => [r.id, r.calls]));
  const counts = new Map<string, number>();
  function sum(node: ResourceBranch): number {
    const total =
      (node.resource ? (calls.get(node.resource.id) ?? 0) : 0) + node.children.reduce((n, c) => n + sum(c), 0);
    counts.set(node.id, total);
    return total;
  }
  sum(root);
  return counts;
}

export function radialResources(root: ResourceBranch, page: number) {
  const children = root.children.slice(page * 12, (page + 1) * 12);
  const nodes: {
    branch: ResourceBranch;
    x: number;
    y: number;
    angle: number;
    parentX: number;
    parentY: number;
    depth: number;
  }[] = [];
  children.forEach((branch, i) => {
    const angle = (i / children.length) * 360 - 90;
    const position = (a: number, radius: number) => ({
      x: 450 + Math.cos((a * Math.PI) / 180) * radius,
      y: 350 + Math.sin((a * Math.PI) / 180) * radius,
    });
    const p = position(angle, branch.children.length ? 125 : 245);
    nodes.push({ branch, ...p, angle, parentX: 450, parentY: 350, depth: 1 });
    branch.children.slice(0, 5).forEach((leaf, j, group) => {
      const leafAngle =
        angle +
        (j - (group.length - 1) / 2) * Math.min(10, 280 / Math.max(1, children.length) / Math.max(1, group.length));
      nodes.push({ branch: leaf, ...position(leafAngle, 245), angle: leafAngle, parentX: p.x, parentY: p.y, depth: 2 });
    });
  });
  return nodes;
}
