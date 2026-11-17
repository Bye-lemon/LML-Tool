import { expect, it } from "vitest";
import { dllEdgeLabel, dllGraphData, dllLayoutKey } from "@/lib/dll-dependency-graph";
import type { PeDependencyEdge, PeModule } from "@/lib/pe-dependencies";

const colors = {
  text: "text",
  fill: "fill",
  line: "line",
  active: "active",
  muted: "muted",
  danger: "danger",
  warning: "warning",
};
const makeModule = (id: string, resolution: PeModule["resolution"]): PeModule => ({
  id,
  name: `${id}.dll`,
  path: null,
  architecture: "x64",
  resolution,
  depth: 0,
  parent: null,
  parentId: null,
  imports: [],
  missingSymbols: [],
  forwardedTo: [],
});
const modules = [
  makeModule("app", "root"),
  makeModule("missing", "missing"),
  makeModule("wrong", "architecture-mismatch"),
];
const edges: PeDependencyEdge[] = [
  {
    id: "import",
    sourceId: "app",
    targetId: "missing",
    library: "missing.dll",
    resolvedAs: null,
    kind: "import",
    resolution: "missing",
    missingSymbols: [],
  },
  {
    id: "forward",
    sourceId: "missing",
    targetId: "app",
    library: "api-set.dll",
    resolvedAs: "app.dll",
    kind: "forwarder",
    resolution: "resolved-cycle-or-shared",
    missingSymbols: [],
  },
];

it("preserves edge direction, cycle identity, resolution colors and missing symbol diagnostics", () => {
  const data = dllGraphData(
    [{ ...modules[0], missingSymbols: ["Symbol"] }, ...modules.slice(1)],
    edges,
    new Set(modules.map((module) => module.id)),
    null,
    colors,
  );
  expect(data.edges?.map(({ source, target }) => [source, target])).toEqual([
    ["app", "missing"],
    ["missing", "app"],
  ]);
  expect(data.nodes?.map((node) => node.style?.stroke)).toEqual(["active", "danger", "warning"]);
  expect(data.nodes?.[0].style?.labelText).toContain("缺少 1 个符号");
  expect(data.edges?.[1].style?.lineDash).toEqual([5, 4]);
  expect(data.edges?.every((edge) => edge.style?.endArrow)).toBe(true);
});
it("filters only visible endpoints and retains alias and delayed import labels", () => {
  expect(dllGraphData(modules, edges, new Set(["app"]), null, colors).edges).toEqual([]);
  expect(dllEdgeLabel({ ...edges[1], kind: "delayImport" })).toBe("api-set.dll → app.dll · 延迟");
  expect(dllEdgeLabel(edges[1])).toBe("api-set.dll → app.dll · 转发");
  expect(dllGraphData(modules, edges, new Set(["wrong"]), "wrong", colors).nodes?.[0].style?.lineWidth).toBe(3);
});
it("invalidates cached positions when an edge endpoint changes under the same edge id", () => {
  expect(dllLayoutKey(modules, edges)).not.toBe(dllLayoutKey(modules, [{ ...edges[0], targetId: "wrong" }, edges[1]]));
});
