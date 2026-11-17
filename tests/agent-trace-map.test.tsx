import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TraceResourceMap } from "@/components/agent-trace/TraceResourceMap";
import { resourceBranchCounts, resourceTree } from "@/lib/agent-trace/resources";
import { resourceFixture } from "./fixtures/agent-trace-resources";

vi.mock("@/components/agent-trace/TraceResourceG6Map", async () => ({
  default: (await import("./fixtures/resource-map-test-renderer")).ResourceMapTestRenderer,
}));
afterEach(cleanup);

it("preserves selection and expansion across G6 layouts without exposing engine comparison controls", async () => {
  const resources = resourceFixture.resources;
  const branch = resourceTree(resources, "D:/fixture");
  const counts = resourceBranchCounts(branch, resources);
  function Harness() {
    const [layoutMode, setLayoutMode] = useState<"structured" | "radial">("structured");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    return (
      <TraceResourceMap
        layoutMode={layoutMode}
        onLayoutModeChange={setLayoutMode}
        branch={branch}
        resources={resources}
        liveResources={resources}
        counts={counts}
        currentCounts={new Map()}
        selectedId={selectedId}
        focus={null}
        following={false}
        onFollowing={() => {}}
        onPause={() => {}}
        onChoose={(node) => setSelectedId(node.resource?.id ?? null)}
      />
    );
  }
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "展开src" }));
  fireEvent.click(screen.getByRole("button", { name: /^AppLayout.tsx，/ }));
  fireEvent.click(screen.getByRole("button", { name: "全部调用关联" }));
  fireEvent.click(screen.getByRole("button", { name: "径向图" }));
  expect(await screen.findByRole("group", { name: "资源地图" })).toHaveAttribute("data-layout", "radial");
  expect(screen.getByRole("button", { name: /^AppLayout.tsx，/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "全部调用关联" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "选择地图节点" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "收起src" }));
  expect(screen.queryByRole("button", { name: /^AppLayout.tsx，/ })).not.toBeInTheDocument();
});
