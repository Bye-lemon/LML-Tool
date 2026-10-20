import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TraceResources } from "@/components/agent-trace/TraceResources";
import { traceApi } from "@/lib/agent-trace/api";
import { resourceTree } from "@/lib/agent-trace/resources";
import { analysis } from "./fixtures/agent-trace-data";
import { resourceFixture } from "./fixtures/agent-trace-resources";

// d3-drag reads MouseEvent.view. jsdom/user-event omit it; browsers supply Window.
function supplyMouseView(event: MouseEvent) {
  if (!event.view) Object.defineProperty(event, "view", { value: window });
}
const mouseEvents = ["mousedown", "mousemove", "mouseup"] as const;
beforeEach(() => mouseEvents.forEach((type) => window.addEventListener(type, supplyMouseView, true)));

afterEach(() => {
  mouseEvents.forEach((type) => window.removeEventListener(type, supplyMouseView, true));
  cleanup();
  vi.restoreAllMocks();
});

it("scrubs the real time axis without revealing final outcomes early", async () => {
  vi.spyOn(traceApi, "resources").mockResolvedValue(resourceFixture);
  const user = userEvent.setup();
  show();
  const slider = await screen.findByRole("slider", { name: "资源重放位置" });
  fireEvent.change(slider, { target: { value: resourceFixture.resources[1].touches[0].start! + 100 } });
  await user.click(screen.getByRole("button", { name: /^文件与目录，/ }));
  await user.click(screen.getByRole("button", { name: /^AppLayout.tsx，/ }));
  expect(within(screen.getByRole("complementary", { name: "资源详情" })).queryByText("失败")).not.toBeInTheDocument();
  fireEvent.change(slider, { target: { value: resourceFixture.resources[1].touches[0].end! } });
  expect(within(screen.getByRole("complementary", { name: "资源详情" })).getByText("失败")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下一处失败" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "播放资源重放" }));
  expect(screen.getByRole("button", { name: "暂停资源重放" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "暂停资源重放" }));
  expect(screen.getByRole("button", { name: "播放资源重放" })).toBeInTheDocument();
});
function show(turn: string | null = null) {
  const onEvidence = vi.fn(),
    onLocate = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceResources analysis={analysis} turnId={turn} onEvidence={onEvidence} onLocate={onLocate} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { onEvidence, onLocate };
}
it("drills into file resources and locates the actual failed call", async () => {
  const spy = vi.spyOn(traceApi, "resources").mockResolvedValue(resourceFixture);
  const user = userEvent.setup();
  const { onEvidence, onLocate } = show("a");
  await user.click(await screen.findByRole("button", { name: /^文件与目录，/ }));
  await user.click(within(screen.getByRole("complementary", { name: "资源详情" })).getByTitle("src"));
  await user.click(screen.getByRole("button", { name: /^AppLayout.tsx，/ }));
  expect(
    within(screen.getByRole("complementary", { name: "资源详情" })).getByText("D:/fixture/src/AppLayout.tsx"),
  ).toBeInTheDocument();
  expect(screen.getByText("失败")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "证据" }));
  expect(onEvidence).toHaveBeenCalledWith(6);
  await user.click(screen.getByRole("button", { name: "定位轨迹" }));
  expect(onLocate).toHaveBeenCalledWith(expect.objectContaining({ line: 6 }));
  expect(spy).toHaveBeenCalledWith("fixture", "a");
});
it("filters resources without inventing timestamps and reports an empty search", async () => {
  vi.spyOn(traceApi, "resources").mockResolvedValue(resourceFixture);
  const user = userEvent.setup();
  show();
  await screen.findByRole("group", { name: "资源关系径向地图" });
  await user.click(screen.getByRole("combobox", { name: "资源类型" }));
  await user.click(await screen.findByRole("option", { name: /^网站$/ }));
  await user.click(screen.getByRole("button", { name: /^github.com，/ }));
  expect(screen.getByRole("button", { name: "定位轨迹" })).toBeDisabled();
  await user.type(screen.getByRole("textbox", { name: "搜索资源" }), "not-in-log");
  expect(screen.getByText("没有符合筛选条件的资源。")).toBeInTheDocument();
});
it("offers retry after a failed resource query", async () => {
  const spy = vi
    .spyOn(traceApi, "resources")
    .mockRejectedValueOnce(new Error("资源读取失败"))
    .mockResolvedValue(resourceFixture);
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("button", { name: "重试资源地图" }));
  await waitFor(() => expect(screen.getByRole("group", { name: "资源关系径向地图" })).toBeInTheDocument());
  expect(spy).toHaveBeenCalledTimes(2);
});
it("groups project paths separately from outside resources", () => {
  const tree = resourceTree(
    [
      ...resourceFixture.resources,
      { ...resourceFixture.resources[0], id: "outside", label: "D:/other/src/main.tsx" },
      { ...resourceFixture.resources[0], id: "relative", label: "src/unknown.tsx" },
    ],
    "D:\\fixture",
  );
  const files = tree.children.find((n) => n.kind === "file")!;
  expect(files.children.some((n) => n.label === "src")).toBe(true);
  expect(files.children.some((n) => n.label === "外部路径")).toBe(true);
  expect(files.children.some((n) => n.label === "未解析相对路径")).toBe(true);
});

it("rejects a resource snapshot from another analysis revision", async () => {
  vi.spyOn(traceApi, "resources").mockResolvedValue({ ...resourceFixture, revision: "changed" });
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("日志版本已变化");
  expect(screen.queryByRole("group", { name: "资源关系径向地图" })).not.toBeInTheDocument();
});

it("paginates complete resource history without limiting replay data", async () => {
  const file = resourceFixture.resources[0];
  const touches = Array.from({ length: 205 }, (_, i) => ({ ...file.touches[0], line: i + 1 }));
  vi.spyOn(traceApi, "resources").mockResolvedValue({
    ...resourceFixture,
    resources: [{ ...file, calls: 205, touches }],
  });
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("button", { name: /^文件与目录，/ }));
  await user.click(screen.getByRole("button", { name: /^main.tsx，/ }));
  const details = within(screen.getByRole("complementary", { name: "资源详情" }));
  expect(details.getByText("205 条关联")).toBeInTheDocument();
  expect(details.getAllByRole("button", { name: "证据" })).toHaveLength(50);
  for (let i = 0; i < 4; i++) await user.click(details.getByRole("button", { name: "下一页" }));
  expect(details.getAllByRole("button", { name: "证据" })).toHaveLength(5);
  expect(details.getByText(/L205/)).toBeInTheDocument();
});
