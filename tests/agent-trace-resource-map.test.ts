import { expect, it } from "vitest";
import {
  mapCallEdges,
  projectResourceMap,
  resourceMapRadialPositions,
  RESOURCE_MAP_LIMIT,
} from "@/lib/agent-trace/resource-map";
import { resourceTree, type ResourceBranch } from "@/lib/agent-trace/resources";
import { resourceFixture } from "./fixtures/agent-trace-resources";

it("keeps radial positions finite, centered and independent of replay counts", () => {
  const root = resourceTree(resourceFixture.resources, "D:/fixture");
  const { items } = projectResourceMap(root, {});
  const positions = resourceMapRadialPositions(items);
  expect(Math.hypot(positions.root.x, positions.root.y)).toBe(0);
  expect(Object.keys(positions)).toHaveLength(items.length);
  expect(Object.values(positions).every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  const replayItems = items.map((item) => ({ ...item, branch: { ...item.branch, count: 0 } }));
  expect(resourceMapRadialPositions(replayItems)).toEqual(positions);
});

it("reveals a searched file beyond a batch and preserves its ancestry within the node budget", () => {
  const files = Array.from({ length: 400 }, (_, i) => ({
    ...resourceFixture.resources[0],
    id: `f${i}`,
    label: `D:/fixture/folder${i}/file.ts`,
  }));
  const root = resourceTree(files, "D:/fixture");
  const expanded = { root: 400, [root.children[0].id]: 400 };
  const { items, limited } = projectResourceMap(root, expanded, "f399");
  expect(limited).toBe(true);
  expect(items.length).toBeLessThanOrEqual(RESOURCE_MAP_LIMIT);
  const target = items.find(({ branch }) => branch.resource?.id === "f399");
  expect(target).toBeDefined();
  for (const item of items)
    if (item.parentId) expect(items.some(({ branch }) => branch.id === item.parentId)).toBe(true);
});

it("can collapse a branch without removing its recorded resource facts", () => {
  const root = resourceTree(resourceFixture.resources, "D:/fixture");
  const files = root.children.find(({ kind }) => kind === "file")!;
  const { items } = projectResourceMap(root, { [files.id]: 0 });
  expect(items.find(({ branch }) => branch.id === files.id)?.shown).toBe(0);
  expect(items.some(({ parentId }) => parentId === files.id)).toBe(false);
  expect(files.count).toBeGreaterThan(0);
});

it("only shows call links already reached by the replay cursor", () => {
  const touch = resourceFixture.resources[0].touches[0];
  const tool = { ...resourceFixture.resources[0], id: "tool", kind: "tool", label: touch.tool };
  const file = { ...resourceFixture.resources[0], id: "file" };
  const resources = [tool, file];
  const root = resourceTree(resources, "D:/fixture");
  const expandAll = (branch: ResourceBranch): [string, number][] => [
    [branch.id, 100],
    ...branch.children.flatMap(expandAll),
  ];
  const { items } = projectResourceMap(root, Object.fromEntries(expandAll(root)));
  expect(mapCallEdges(items, resources, [], "file", true).edges).toEqual([]);
  expect(mapCallEdges(items, resources, resources, null, false).edges).toEqual([]);
  expect(mapCallEdges(items, resources, resources, "file", false).edges).toHaveLength(1);
  const unrelated = { ...file, touches: [{ ...touch, line: touch.line + 100 }] };
  expect(mapCallEdges(items, [tool, unrelated], [tool, unrelated], "file", true).edges).toEqual([]);
});
