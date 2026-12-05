import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { TokenizerPicker } from "@/components/nlp/TokenizerPicker";
import { RepositoryFileActions } from "@/components/RepositoryFileActions";

afterEach(cleanup);
const items = ["org/first", "org/second"].map((model) => ({ model, algorithm: "BPE", vocab_size: 100, bytes: 20 }));

it("filters cached models without committing arbitrary search text, and supports keyboard selection", async () => {
  const change = vi.fn();
  const user = userEvent.setup();
  render(<TokenizerPicker items={items} value="org/first" onValueChange={change} />);
  const input = screen.getByRole("combobox", { name: "实验分词器" });
  expect(input).toHaveValue("org/first");
  await user.click(input);
  await user.clear(input);
  await user.type(input, "no-such-model");
  expect(await screen.findByText("没有匹配的已缓存分词器")).toBeVisible();
  expect(change).not.toHaveBeenCalled();
  await user.clear(input);
  await user.type(input, "second");
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true, keyCode: 229 });
  expect(change).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(change).toHaveBeenCalledWith("org/second"));
});

it("disables the cache picker while loading or empty", () => {
  const view = render(<TokenizerPicker items={items} value="org/first" loading onValueChange={vi.fn()} />);
  expect(screen.getByRole("combobox")).toBeDisabled();
  view.rerender(<TokenizerPicker items={[]} value="" onValueChange={vi.fn()} />);
  expect(screen.getByRole("combobox")).toBeDisabled();
});

it("keeps selection after download and scopes Escape to the action bar", async () => {
  const download = vi.fn();
  const clear = vi.fn();
  const user = userEvent.setup();
  render(
    <>
      <input aria-label="outside" />
      <RepositoryFileActions count={2} total={4} busy={false} onDownload={download} onClear={clear} />
    </>,
  );
  await user.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  expect(download).toHaveBeenCalledTimes(1);
  expect(clear).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByLabelText("outside"), { key: "Escape" });
  expect(clear).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole("button", { name: "清除选择" }), { key: "Escape" });
  expect(clear).toHaveBeenCalledTimes(1);
});

it("blocks clear and download while a transfer is busy", async () => {
  const download = vi.fn();
  const clear = vi.fn();
  render(<RepositoryFileActions count={1} total={2} busy onDownload={download} onClear={clear} />);
  const button = screen.getByRole("button", { name: "清除选择" });
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ })).toHaveAttribute("aria-disabled", "true");
  fireEvent.keyDown(button, { key: "Escape" });
  expect(clear).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});
