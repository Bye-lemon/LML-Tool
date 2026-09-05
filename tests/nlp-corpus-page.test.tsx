import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inspectCorpus, parseTextCorpus } from "@/lib/nlp-corpus";
import CorpusPage from "@/pages/nlp/CorpusPage";
import { setNlpText } from "@/lib/nlp-workspace";
import { NlpResourceScope, getNlpResourceSnapshot } from "@/lib/nlp-resources";

const mocks = vi.hoisted(() => ({ read: vi.fn(), inspect: vi.fn() }));
vi.mock("@/lib/nlp-corpus-worker", () => ({ readCorpusInWorker: mocks.read, inspectCorpusInWorker: mocks.inspect }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue(
    parseTextCorpus("a.jsonl", '{"text":"hello","other":"x"}\n{"text":"hello","other":"y"}'),
  );
  mocks.inspect.mockImplementation(async (files, limit, _signal, mode) => inspectCorpus(files, limit, mode));
});
afterEach(cleanup);

it("edits the page's incoming text before loading it as a local TXT corpus", async () => {
  setNlpText("shared\nshared");
  render(<CorpusPage />);
  expect(screen.getByLabelText("逐行文本")).toHaveValue("shared\nshared");
  fireEvent.change(screen.getByLabelText("逐行文本"), { target: { value: "edited\n语料" } });
  fireEvent.click(screen.getByRole("button", { name: "检查文本（逐行）" }));
  await waitFor(() => expect(mocks.read).toHaveBeenCalledOnce());
  const file = mocks.read.mock.calls[0][0] as File;
  expect(file.name).toBe("逐行文本.txt");
  expect(file.size).toBe(new Blob(["edited\n语料"]).size);
});

it("imports text fields, opens duplicate sample for transfer and reanalyzes field selection", async () => {
  render(
    <NlpResourceScope path="/nlp/corpus">
      <CorpusPage />
    </NlpResourceScope>,
  );
  fireEvent.change(screen.getByLabelText("导入语料文件"), { target: { files: [new File(["test"], "a.jsonl")] } });
  const field = await screen.findByLabelText("a.jsonl 文本字段");
  const sample = await screen.findByRole("button", { name: /a.jsonl · 记录位置 2/ });
  fireEvent.click(sample);
  expect(screen.getByLabelText("原始语料记录")).toHaveTextContent('"other": "y"');
  expect(
    getNlpResourceSnapshot()
      .resources.find((resource) => resource.source === "语料体检")
      ?.getText(),
  ).toBe("hello");
  expect(screen.queryByRole("link", { name: "发送文本" })).not.toBeInTheDocument();
  fireEvent.change(field, { target: { value: "other" } });
  await waitFor(() => expect(screen.queryByRole("button", { name: /a.jsonl · 记录位置 2/ })).not.toBeInTheDocument());
  expect(screen.getByText("在已检查范围内未发现上述异常。")).toBeInTheDocument();
});

it("keeps a valid file when another file fails", async () => {
  mocks.read.mockRejectedValueOnce(new Error("invalid parquet"));
  render(<CorpusPage />);
  fireEvent.change(screen.getByLabelText("导入语料文件"), {
    target: { files: [new File(["bad"], "bad.parquet"), new File(["ok"], "a.jsonl")] },
  });
  expect(await screen.findByText("bad.parquet：invalid parquet")).toBeInTheDocument();
  expect(await screen.findByLabelText("a.jsonl 文本字段")).toBeInTheDocument();
});

it("blocks old sample actions during reanalysis and resets a disappearing facet", async () => {
  render(<CorpusPage />);
  fireEvent.change(screen.getByLabelText("导入语料文件"), { target: { files: [new File(["x"], "a.jsonl")] } });
  const sample = await screen.findByRole("button", { name: /a.jsonl · 记录位置 2/ });
  fireEvent.change(screen.getByLabelText("筛选异常类型"), { target: { value: "重复文本" } });
  let complete!: (report: ReturnType<typeof inspectCorpus>) => void;
  mocks.inspect.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  fireEvent.change(screen.getByLabelText("a.jsonl 文本字段"), { target: { value: "other" } });
  expect(sample).toBeDisabled();
  expect(screen.getByRole("button", { name: "导出筛选样本 JSONL" })).toBeDisabled();
  await act(async () => complete(inspectCorpus([])));
  expect(screen.getByLabelText("筛选异常类型")).toHaveValue("");
});
