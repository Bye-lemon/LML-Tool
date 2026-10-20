import { expect, it } from "vitest";
import {
  resourceGraphLayout,
  resourceGraphFrame,
  resourceGraphPath,
  resourceCallRelations,
  resourceCurve,
  RESOURCE_GRAPH_LIMIT,
} from "@/lib/agent-trace/resource-graph";
import { resourceTree, type ResourceBranch } from "@/lib/agent-trace/resources";
import { resourceFixture } from "./fixtures/agent-trace-resources";

it("places terminal nodes at the same radius across different directory depths", () => {
  const leaf = (id: string): ResourceBranch => ({ id, label: id, kind: "file", count: 1, children: [] });
  const deep = { ...leaf("directory"), children: [{ ...leaf("nested"), children: [leaf("deep-file")] }] };
  const root = { ...leaf("root"), children: [leaf("shallow-file"), deep] };
  const before = JSON.stringify(root);
  const layout = resourceGraphLayout(root, 0, {});
  const shallow = layout.items.find((item) => item.branch.id === "shallow-file")!;
  const distant = layout.items.find((item) => item.branch.id === "deep-file")!;
  expect(Math.hypot(shallow.x, shallow.y)).toBeCloseTo(Math.hypot(distant.x, distant.y), 8);
  expect(Math.hypot(layout.items[0].x, layout.items[0].y)).toBe(0);
  expect(JSON.stringify(root)).toBe(before);
});

it("keeps an empty scope at the origin and gives a single resource finite coordinates", () => {
  const root: ResourceBranch = { id: "root", label: "root", kind: "root", count: 0, children: [] };
  expect(resourceGraphLayout(root, 0, {}).items).toMatchObject([{ x: 0, y: 0 }]);
  const layout = resourceGraphLayout({ ...root, children: [{ ...root, id: "only" }] }, 0, {});
  expect(layout.items).toHaveLength(2);
  expect(layout.items.every((item) => Number.isFinite(item.x) && Number.isFinite(item.y))).toBe(true);
  expect(Math.hypot(layout.items[1].x, layout.items[1].y)).toBeGreaterThan(0);
});

it("centers the full circular frame on the root and includes dragged nodes and labels", () => {
  const root: ResourceBranch = { id: "root", label: "root", kind: "root", count: 1, children: [] };
  const layout = resourceGraphLayout(
    { ...root, children: [{ ...root, id: "file", label: "a-long-resource-name.ts" }] },
    0,
    {},
  );
  const frame = resourceGraphFrame(layout.items);
  expect(frame.x + frame.width / 2).toBe(0);
  expect(frame.y + frame.height / 2).toBe(0);
  expect(frame.width).toBe(frame.height);
  expect(frame.width / 2).toBeGreaterThan(Math.hypot(layout.items[1].x, layout.items[1].y) + 100);
  expect(resourceGraphFrame(layout.items, { file: { x: 1400, y: -900 } }).width).toBeGreaterThan(frame.width);
});

it("keeps resource structure immutable and layout independent of replay counts", () => {
  const root = resourceTree(resourceFixture.resources, "D:/fixture");
  const before = JSON.stringify(root);
  const first = resourceGraphLayout(root, 0, {});
  const position = first.items.map(({ branch, x, y }) => [branch.id, x, y]);
  expect(JSON.stringify(root)).toBe(before);
  const changeCounts = (branch: ResourceBranch) => {
    branch.count = 0;
    branch.children.forEach(changeCounts);
  };
  changeCounts(root);
  expect(resourceGraphLayout(root, 0, {}).items.map(({ branch, x, y }) => [branch.id, x, y])).toEqual(position);
});

it("expands and collapses an existing branch without adding resource relations", () => {
  const root = resourceTree(resourceFixture.resources, "D:/fixture");
  const path = resourceGraphPath(root, resourceFixture.resources[1].id);
  expect(path.at(-1)?.resource?.id).toBe(resourceFixture.resources[1].id);
  expect(resourceGraphPath(root, "absent")).toEqual([]);
  const parent = path.at(-2)!;
  const expanded = resourceGraphLayout(root, 0, Object.fromEntries(path.map((n) => [n.id, n.children.length])));
  expect(expanded.items.some((n) => n.branch.resource?.id === resourceFixture.resources[1].id)).toBe(true);
  for (const item of expanded.items.filter((n) => n.parentId)) {
    expect(expanded.items.find((n) => n.branch.id === item.parentId)?.branch.children).toContain(item.branch);
  }
  expect(
    resourceGraphLayout(root, 0, { [parent.id]: 0 }).items.some(
      (n) => n.branch.resource?.id === resourceFixture.resources[1].id,
    ),
  ).toBe(false);
});

it("bounds expanded graphs and exposes truncation", () => {
  const leaf = (id: string): ResourceBranch => ({ id, label: id, kind: "file", count: 1, children: [] });
  const branches = Array.from({ length: 12 }, (_, i) => ({
    ...leaf(`group${i}`),
    children: Array.from({ length: 30 }, (_, j) => leaf(`${i}/${j}`)),
  }));
  const root = { ...leaf("root"), children: branches };
  const layout = resourceGraphLayout(root, 0, Object.fromEntries(branches.map((n) => [n.id, 30])));
  expect(layout.items).toHaveLength(RESOURCE_GRAPH_LIMIT);
  expect(layout.limited).toBe(true);
  expect(layout.items.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
  expect(new Set(layout.items.map((n) => n.branch.id)).size).toBe(RESOURCE_GRAPH_LIMIT);
});

it("connects only resources with a matching recorded tool and source line", () => {
  const touch = { ...resourceFixture.resources[1].touches[0], line: 6, tool: "read_file" };
  const tool = { ...resourceFixture.resources[0], id: "read", kind: "tool", touches: [touch] };
  const file = {
    ...resourceFixture.resources[1],
    id: "file",
    kind: "file",
    touches: [touch, touch, { ...touch, line: 7 }],
  };
  const other = { ...file, id: "other", touches: [{ ...touch, tool: "write_file" }] };
  expect(resourceCallRelations([tool, file, other])).toEqual([{ source: "read", target: "file", lines: [6] }]);
  expect(resourceCallRelations([file, other])).toEqual([]);
});

it("draws finite cubic curves with exact endpoints after dragging", () => {
  expect(resourceCurve({ x: 0, y: 0 }, { x: 120, y: -180 })).toMatch(/^M0,0 C.*120,-180$/);
  const source = { x: -120, y: 50 },
    target = { x: 230, y: 280 };
  const curve = resourceCurve(source, target);
  expect(curve).not.toMatch(/NaN|Infinity/);
  expect(resourceCurve(source, target, true)).not.toBe(curve);
});
