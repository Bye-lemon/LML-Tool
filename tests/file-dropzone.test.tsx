import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { FileDropzone } from "@/components/ui/file-dropzone";

afterEach(cleanup);

it("imports through selection and drop and allows selecting the same file again", async () => {
  const onFiles = vi.fn();
  render(<FileDropzone label="导入模式" accept=".txt,.json" onFiles={onFiles} />);
  const file = new File(["hello"], "patterns.txt", { type: "text/plain" });
  const user = userEvent.setup();
  const input = screen.getByLabelText("导入模式", { selector: "input" });
  await user.upload(input, file);
  await user.upload(input, file);
  fireEvent.drop(screen.getByRole("button", { name: "导入模式" }), { dataTransfer: { files: [file] } });
  expect(onFiles.mock.calls).toEqual([[[file]], [[file]], [[file]]]);
});

it("rejects unsupported types and multiple files without importing a partial selection", () => {
  const onFiles = vi.fn();
  render(<FileDropzone label="导入模式" accept=".txt" onFiles={onFiles} />);
  const button = screen.getByRole("button", { name: "导入模式" });
  fireEvent.drop(button, { dataTransfer: { files: [new File(["x"], "bad.exe")] } });
  expect(screen.getByRole("alert")).toHaveTextContent("不支持的文件格式");
  fireEvent.drop(button, { dataTransfer: { files: [new File(["a"], "a.txt"), new File(["b"], "b.txt")] } });
  expect(screen.getByRole("alert")).toHaveTextContent("请一次选择一个文件");
  expect(onFiles).not.toHaveBeenCalled();
});

it("disables both native picking and drops while busy", async () => {
  const onFiles = vi.fn(),
    onNativePick = vi.fn();
  render(<FileDropzone label="导入" disabled onFiles={onFiles} onNativePick={onNativePick} />);
  const button = screen.getByRole("button", { name: "导入" });
  await userEvent.setup().click(button);
  fireEvent.drop(button, { dataTransfer: { files: [new File(["a"], "a.txt")] } });
  expect(button).toBeDisabled();
  expect(onFiles).not.toHaveBeenCalled();
  expect(onNativePick).not.toHaveBeenCalled();
});

it("opens the native picker from the keyboard and keeps drag state across nested children", async () => {
  const onNativePick = vi.fn(),
    onDragState = vi.fn();
  render(<FileDropzone label="导入" onFiles={vi.fn()} onNativePick={onNativePick} onDragState={onDragState} />);
  const button = screen.getByRole("button", { name: "导入" });
  const user = userEvent.setup();
  await user.tab();
  await user.keyboard("{Enter}");
  expect(onNativePick).toHaveBeenCalledOnce();
  const event = { dataTransfer: { types: ["Files"] } };
  fireEvent.dragEnter(button, event);
  fireEvent.dragEnter(button.querySelector("span")!, event);
  fireEvent.dragLeave(button.querySelector("span")!, event);
  expect(onDragState).toHaveBeenLastCalledWith(true);
  fireEvent.dragLeave(button, event);
  expect(onDragState).toHaveBeenLastCalledWith(false);
});
