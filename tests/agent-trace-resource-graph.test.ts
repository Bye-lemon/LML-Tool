import { expect, it } from "vitest";
import { resourceGraphPath, resourceCallRelations } from "@/lib/agent-trace/resource-graph";
import { resourceTree } from "@/lib/agent-trace/resources";
import { resourceFixture } from "./fixtures/agent-trace-resources";

it("locates a recorded resource without inventing a path for an absent resource", () => {
  const root = resourceTree(resourceFixture.resources, "D:/fixture");
  expect(resourceGraphPath(root, resourceFixture.resources[1].id).at(-1)?.resource?.id).toBe(
    resourceFixture.resources[1].id,
  );
  expect(resourceGraphPath(root, "absent")).toEqual([]);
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
