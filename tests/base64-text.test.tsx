import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import Base64TextPanel from "@/components/Base64TextPanel";
vi.mock("@/lib/feedback", () => ({ copyTextToClipboard: vi.fn() }));
afterEach(cleanup);
it("roundtrips the UTF8 byte limit and rejects multibyte overflow", () => {
  render(<Base64TextPanel />);
  const source = screen.getByLabelText("UTF-8 文本");
  const limitText = "a".repeat(1024 * 1024);
  fireEvent.change(source, { target: { value: limitText } });
  fireEvent.click(screen.getByRole("button", { name: "编码文本 →" }));
  fireEvent.change(source, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "← 解码为文本" }));
  expect(source).toHaveValue(limitText);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.change(source, { target: { value: "中".repeat(350000) } });
  fireEvent.click(screen.getByRole("button", { name: "编码文本 →" }));
  expect(screen.getByRole("alert")).toHaveTextContent("1 MiB UTF-8");
});
it("encodes UTF8 text and decodes URL-safe text using explicit actions", async () => {
  render(<Base64TextPanel />);
  fireEvent.change(screen.getByLabelText("UTF-8 文本"), { target: { value: "你好😀" } });
  await userEvent.click(screen.getByRole("button", { name: "编码文本 →" }));
  expect(screen.getByLabelText("文本的 Base64")).toHaveValue("5L2g5aW98J+YgA==");
  fireEvent.change(screen.getByLabelText("文本的 Base64"), { target: { value: "5L2g5aW98J-YgA" } });
  await userEvent.click(screen.getByRole("button", { name: "← 解码为文本" }));
  expect(screen.getByLabelText("UTF-8 文本")).toHaveValue("你好😀");
});
it("shows invalid UTF8 and Base64 errors without replacing existing source text", async () => {
  render(<Base64TextPanel />);
  fireEvent.change(screen.getByLabelText("UTF-8 文本"), { target: { value: "keep" } });
  fireEvent.change(screen.getByLabelText("文本的 Base64"), { target: { value: "/w==" } });
  await userEvent.click(screen.getByRole("button", { name: "← 解码为文本" }));
  expect(screen.getByRole("alert")).toHaveTextContent("不是有效 UTF-8");
  expect(screen.getByLabelText("UTF-8 文本")).toHaveValue("keep");
});
