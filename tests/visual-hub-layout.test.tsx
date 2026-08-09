import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { VisualHubLayout, VisualHubToolbar } from "@/components/visual/VisualHubLayout";

function ChildPage() {
  return (
    <div>
      <VisualHubToolbar>
        <button type="button">导出 PNG</button>
      </VisualHubToolbar>
      <p>子页面内容</p>
    </div>
  );
}

describe("VisualHubLayout", () => {
  it("portals child toolbar into the hub tab row", async () => {
    render(
      <MemoryRouter initialEntries={["/lab/a"]}>
        <Routes>
          <Route
            path="/lab"
            element={
              <VisualHubLayout
                title="测试实验室"
                description="用于单元测试的 hub 布局"
                navLabel="测试子工具"
                tabs={[
                  { to: "/lab/a", label: "A" },
                  { to: "/lab/b", label: "B" },
                ]}
              />
            }
          >
            <Route path="a" element={<ChildPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "测试实验室" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "测试子工具" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "导出 PNG" })).toBeInTheDocument();
    expect(screen.getByText("子页面内容")).toBeInTheDocument();
  });
});
