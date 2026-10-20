import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { TableDemo } from "./App";
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("sorts numeric model sizes, pages, filters and resets to the first page", async () => {
  render(<TableDemo />);
  fireEvent.click(screen.getByRole("button", { name: "模型大小" }));
  expect(within(screen.getAllByRole("row")[1]).getByText("Qwen3-8B")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "模型大小" }));
  expect(within(screen.getAllByRole("row")[1]).getByText("MiniLM-L6-v2")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getByText(/第 2 \/ 2 页/)).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索模型" }), { target: { value: "does-not-exist" } });
  expect(screen.getByText("没有匹配的模型")).toBeInTheDocument();
  expect(await screen.findByText(/第 1 \/ 1 页/)).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "清除筛选" })[0]);
  expect(screen.getByText("MiniLM-L6-v2")).toBeInTheDocument();
});
it("preserves selection across pages and makes hidden selections explicit", () => {
  render(<TableDemo />);
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 Qwen3-Embedding-0.6B" }));
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 Qwen2.5-Coder-7B" }));
  expect(screen.getByText("已选 2 项")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索模型" }), { target: { value: "Qwen3-Embedding" } });
  expect(screen.getByText(/筛选内 1 项/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "取消选择" }));
  expect(screen.queryByText("已选 2 项")).not.toBeInTheDocument();
});
it("reads validated saved columns and reports persistence failure without losing the table", () => {
  localStorage.setItem("lml-table-demo-columns-v1", JSON.stringify({ updated: false, name: false, status: "bad" }));
  const rendered = render(<TableDemo />);
  expect(screen.queryByRole("button", { name: "更新时间" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "模型名称" })).toBeInTheDocument();
  rendered.unmount();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  render(<TableDemo />);
  expect(screen.getByRole("alert")).toHaveTextContent("列设置未能保存");
  expect(screen.getByRole("textbox", { name: "搜索模型" })).toBeInTheDocument();
});
