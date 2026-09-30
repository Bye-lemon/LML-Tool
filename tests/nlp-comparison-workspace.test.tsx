import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TokenizerComparison } from "@/components/nlp/TokenizerComparison";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { NlpResourceSharePanel } from "@/components/nlp/NlpResourceSharePanel";
import { NlpResourceScope } from "@/lib/nlp-resources";
import { restoreNlpTransfer, setNlpText, transferNlpText, useNlpWorkspace } from "@/lib/nlp-workspace";
import type { TokenResult } from "@/types/nlp";

const mocks = vi.hoisted(() => ({ encode: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ encodeTokens: mocks.encode }));
const cached = ["one", "two", "three", "four", "five"].map((name) => ({
  model: `org/${name}`,
  algorithm: "BPE",
  vocab_size: 100,
  bytes: 1000,
}));
const result = (text: string, spans: [number, number][] = [[0, text.length]]): TokenResult => ({
  decoded: text,
  tokens: spans.map(([start, end], id) => ({ id, token: text.slice(start, end), start, end, special: false })),
});
beforeEach(() => {
  vi.useFakeTimers();
  mocks.encode.mockReset();
  mocks.encode.mockResolvedValue(result("你好"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function runDebounce() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

it("dispatches two models concurrently and ignores old results when text changes", async () => {
  const pending = new Map<string, (value: TokenResult) => void>();
  mocks.encode.mockImplementation(
    (model: string, text: string) => new Promise((resolve) => pending.set(`${model}:${text}`, resolve)),
  );
  const view = render(<TokenizerComparison text="旧" cached={cached} special={false} />);
  await runDebounce();
  expect(mocks.encode).toHaveBeenCalledTimes(2);
  expect(pending.size).toBe(2);
  view.rerender(<TokenizerComparison text="新" cached={cached} special={true} />);
  await runDebounce();
  expect(mocks.encode).toHaveBeenCalledWith("org/two", "新", true);
  await act(async () => {
    pending.get("org/one:新")!(result("新"));
    pending.get("org/two:新")!(result("新"));
  });
  expect(screen.getAllByRole("button", { name: "新" })).toHaveLength(2);
  await act(async () => {
    pending.get("org/one:旧")!(
      result("旧", [
        [0, 1],
        [0, 1],
      ]),
    );
    pending.get("org/two:旧")!(
      result("旧", [
        [0, 1],
        [0, 1],
      ]),
    );
  });
  expect(screen.getAllByRole("button", { name: "新" })).toHaveLength(2);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("requires two selected models, caps selection at four, and isolates model failures", async () => {
  mocks.encode.mockImplementation((model: string) =>
    model === "org/two" ? Promise.reject(new Error("词表损坏")) : Promise.resolve(result("你好")),
  );
  render(<TokenizerComparison text="你好" cached={cached} special={false} />);
  fireEvent.click(formControl(screen.getByLabelText("org/two")));
  await runDebounce();
  expect(mocks.encode).not.toHaveBeenCalled();
  fireEvent.click(formControl(screen.getByLabelText("org/two")));
  fireEvent.click(formControl(screen.getByLabelText("org/three")));
  fireEvent.click(formControl(screen.getByLabelText("org/four")));
  expect(formControl(screen.getByLabelText("org/five"))).toBeDisabled();
  await runDebounce();
  expect(mocks.encode).toHaveBeenCalledTimes(4);
  expect(screen.getByRole("alert")).toHaveTextContent("词表损坏");
  expect(screen.getAllByRole("button", { name: "你好" })).toHaveLength(3);
});

it("shows model-specific special token IDs and positions in the comparison table", async () => {
  mocks.encode.mockImplementation((model: string) =>
    Promise.resolve({
      decoded: "你好",
      tokens: [
        {
          id: model === "org/one" ? 42 : 99,
          token: model === "org/one" ? "<bos>" : "[CLS]",
          start: 0,
          end: 0,
          special: true,
        },
        ...result("你好").tokens,
      ],
    }),
  );
  render(<TokenizerComparison text="你好" cached={cached.slice(0, 2)} special />);
  await runDebounce();
  const table = screen.getByRole("table", { name: "分词统计对比" });
  const region = screen.getByRole("region", { name: "分词统计对比，可横向滚动" });
  expect(table.parentElement).toBe(region);
  expect(region).toHaveAttribute("tabindex", "0");
  region.focus();
  expect(region).toHaveFocus();
  expect(table).toHaveTextContent('#0 / 42 / "<bos>"');
  expect(table).toHaveTextContent('#0 / 99 / "[CLS]"');
});

it("highlights every overlapping UTF16 span in other tokenizers including repeated byte spans", async () => {
  const text = "a👋b";
  mocks.encode.mockImplementation((model: string) =>
    Promise.resolve(
      result(
        text,
        model === "org/one"
          ? [
              [0, 1],
              [1, 3],
              [3, 4],
            ]
          : [
              [0, 3],
              [1, 3],
              [3, 4],
            ],
      ),
    ),
  );
  render(<TokenizerComparison text={text} cached={cached.slice(0, 2)} special={false} />);
  await runDebounce();
  const articles = screen.getAllByRole("article");
  fireEvent.click(within(articles[0]).getByRole("button", { name: "👋" }));
  expect(within(articles[0]).getAllByRole("button", { pressed: true })).toHaveLength(1);
  expect(within(articles[1]).getAllByRole("button", { pressed: true })).toHaveLength(2);
  expect(within(articles[1]).getByRole("button", { name: "b" })).toHaveAttribute("aria-pressed", "false");
});

it("switches comparison representations without changing tokenization and clears selection", async () => {
  mocks.encode.mockResolvedValue({
    decoded: "你好",
    tokens: [{ id: 42, token: "▁你好", start: 0, end: 2, special: false }],
  });
  render(<TokenizerComparison text="你好" cached={cached.slice(0, 2)} special={false} />);
  await runDebounce();
  fireEvent.click(screen.getAllByRole("button", { name: "你好" })[0]);
  fireEvent.click(screen.getByRole("button", { name: "词片段" }));
  expect(screen.getAllByRole("button", { name: "▁你好" })).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Token IDs" }));
  const tokens = screen.getAllByRole("button", { name: "42" });
  expect(tokens).toHaveLength(2);
  expect(tokens[0]).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "清除高亮" }));
  expect(tokens[0]).toHaveAttribute("aria-pressed", "false");
  expect(mocks.encode).toHaveBeenCalledTimes(2);
});

it("retains independent drafts and restores only the chosen transfer target and slot", () => {
  setNlpText("初始文本");
  const source = renderHook(() => useNlpWorkspace("/nlp/unicode"));
  const first = renderHook(() => useNlpWorkspace("/nlp/diff"));
  act(() => transferNlpText("规范化后", "Unicode 检查", "/nlp/diff", "secondary"));
  const id = first.result.current.history[0].id;
  expect(first.result.current.text).toBe("初始文本");
  expect(first.result.current.secondaryText).toBe("规范化后");
  expect(source.result.current.text).toBe("初始文本");
  first.unmount();
  const next = renderHook(() => useNlpWorkspace("/nlp/diff"));
  expect(next.result.current.history[0]).toMatchObject({
    id,
    source: "Unicode 检查",
    target: "/nlp/diff",
    targetSlot: "secondary",
    text: "规范化后",
    beforeText: "",
  });
  act(() => next.result.current.setSecondaryText("其他编辑"));
  act(() => restoreNlpTransfer(id));
  expect(next.result.current.secondaryText).toBe("规范化后");
  expect(next.result.current.text).toBe("初始文本");
  act(() => {
    for (let index = 0; index < 10; index++) transferNlpText(String(index), "test", "/nlp");
  });
  expect(next.result.current.history).toHaveLength(8);
  expect(new Set(next.result.current.history.map((item) => item.id)).size).toBe(8);
});

it("registers page output without controls and shares exact text through the modal content", () => {
  setNlpText("各页初始输入");
  const source = renderHook(() => useNlpWorkspace("/nlp/unicode"));
  const target = renderHook(() => useNlpWorkspace("/nlp/diff"));
  const page = render(
    <NlpResourceScope path="/nlp/unicode">
      <TextTransfer text={"中文\n👋"} source="检查结果" />
    </NlpResourceScope>,
  );
  expect(page.container.textContent).toBe("");
  const onShared = vi.fn();
  render(<NlpResourceSharePanel onShared={onShared} />);
  fireEvent.change(formControl(screen.getByLabelText("目标工具")), { target: { value: "/nlp/diff" } });
  fireEvent.change(formControl(screen.getByLabelText("输入位置")), { target: { value: "secondary" } });
  fireEvent.click(screen.getByRole("button", { name: "共享到文本对比实验室 · B" }));
  expect(target.result.current.text).toBe("各页初始输入");
  expect(target.result.current.secondaryText).toBe("中文\n👋");
  expect(source.result.current.text).toBe("各页初始输入");
  expect(target.result.current.history[0]).toMatchObject({
    source: "检查结果",
    target: "/nlp/diff",
    targetSlot: "secondary",
    text: "中文\n👋",
  });
  expect(onShared).toHaveBeenCalledOnce();
});
