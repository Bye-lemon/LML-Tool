import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { File as NodeFile } from "node:buffer";
import { webcrypto } from "node:crypto";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import {
  buildDatasetManifest,
  selectDatasetRecords,
  defaultDatasetTextField,
  setDatasetFiles,
  useNlpDataset,
  importDatasetFiles,
  jsonDataset,
  type DatasetFile,
} from "@/lib/nlp-dataset";
const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/nlp-corpus-worker", () => ({ readCorpusInWorker: mocks.read }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const file = (text: string): DatasetFile => ({
  data: parseTextCorpus("data.jsonl", text),
  field: "text",
  idField: "id",
  groupField: "group",
});
const source = () => [
  file(
    Array.from({ length: 40 }, (_, i) =>
      JSON.stringify({ id: i, group: i < 35 ? "major" : "minor", text: `row ${i}` }),
    ).join("\n"),
  ),
];
describe("shared dataset sampling and provenance", () => {
  it("isolates dataset subscriptions and preserves state when switching scopes", () => {
    let renders = 0;
    const left = renderHook(
      ({ scope }) => {
        renders++;
        return useNlpDataset(scope);
      },
      { initialProps: { scope: "store-left" } },
    );
    const right = renderHook(() => useNlpDataset("store-right"));
    const before = renders;
    act(() => right.result.current.setConfig({ seed: 99 }));
    expect(renders).toBe(before);
    expect(left.result.current.config.seed).toBe(42);
    left.rerender({ scope: "store-right" });
    expect(left.result.current.config.seed).toBe(99);
    left.rerender({ scope: "store-left" });
    expect(left.result.current.config.seed).toBe(42);
  });
  it("defaults dataset text to a named text column or a non-ID field", () => {
    expect(defaultDatasetTextField(["id", "candidate", "reference"])).toBe("candidate");
    expect(defaultDatasetTextField(["record_id", "Text", "group"])).toBe("Text");
    expect(defaultDatasetTextField(["id", "_id", "payload"])).toBe("payload");
    expect(defaultDatasetTextField([])).toBe("text");
  });
  it("keeps ID-first file imports mapped to their text column", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const contents = "id,candidate,reference\n1,alpha,alpha\n2,beta,BETA";
    mocks.read.mockResolvedValueOnce(parseTextCorpus("pairs.csv", contents));
    const view = renderHook(() => useNlpDataset("id-first-file-import"));
    await act(async () => {
      await importDatasetFiles("id-first-file-import", [new NodeFile([contents], "pairs.csv") as unknown as File]);
    });
    expect(view.result.current.files[0]).toMatchObject({ field: "candidate", idField: "id" });
    expect(view.result.current.records.map((row) => row.text)).toEqual(["alpha", "beta"]);
  });
  it("replays seeded random records and retains source coordinates and invalid rows", () => {
    const files = source();
    const config = { strategy: "random" as const, limit: 10, seed: 42 };
    const a = selectDatasetRecords(files, config);
    expect(a).toEqual(selectDatasetRecords(files, config));
    expect(a).not.toEqual(selectDatasetRecords(files, { ...config, seed: 43 }));
    expect(new Set(a.map((row) => row.key)).size).toBe(10);
    for (const row of a) expect(row.text).toBe(`row ${row.line - 1}`);
    const manifest = buildDatasetManifest(files, config);
    expect(manifest.sampling).toMatchObject({ population: 40, selected: 10, scope: "parsed-rows" });
    expect(manifest.selection).toHaveLength(10);
    const invalid = selectDatasetRecords([file('{"text":""}\n{"text":42}\nbad')], { ...config, strategy: "first" });
    expect(invalid.map((row) => row.error)).toEqual([null, "文本字段不是字符串", "无效 JSONL 记录"]);
  });
  it("equalizes explicit groups without inferring language or excluding missing groups", () => {
    const records = selectDatasetRecords(source(), { strategy: "stratified", limit: 10, seed: 0 });
    expect(records.filter((row) => row.group === "major")).toHaveLength(5);
    expect(records.filter((row) => row.group === "minor")).toHaveLength(5);
    const files = source().map((item) => ({ ...item, groupField: "" }));
    expect(
      selectDatasetRecords(files, { strategy: "stratified", limit: 10, seed: 0 }).every((row) => row.group === null),
    ).toBe(true);
  });
  it("changes the snapshot when actual text or field mapping changes and serializes Parquet bigint", () => {
    const files = source();
    const config = { strategy: "first" as const, limit: 10, seed: 42 };
    const old = buildDatasetManifest(files, config);
    files[0].data.rows[0].values.text = "changed";
    expect(buildDatasetManifest(files, config).fingerprint).not.toBe(old.fingerprint);
    files[0].data.rows[0].values.id = 9007199254740993n;
    expect(selectDatasetRecords(files, config)[0].id).toBe("9007199254740993");
    expect(JSON.parse(jsonDataset(files))[0].data.rows[0].values.id).toBe("9007199254740993");
  });
  it("does not reuse another workbench's dataset; keeps input across unmount", () => {
    setDatasetFiles("dataset-test-a", source());
    const a = renderHook(() => useNlpDataset("dataset-test-a"));
    const b = renderHook(() => useNlpDataset("dataset-test-b"));
    act(() => a.result.current.setConfig({ strategy: "random", limit: 7, seed: 17 }));
    const keys = a.result.current.records.map((row) => row.key);
    expect(b.result.current.records).toHaveLength(0);
    a.unmount();
    const restored = renderHook(() => useNlpDataset("dataset-test-a"));
    expect(restored.result.current.records.map((row) => row.key)).toEqual(keys);
  });
  it("finishes import after the consumer leaves and records real SHA-256", async () => {
    vi.stubGlobal("crypto", webcrypto);
    let finish!: (data: ReturnType<typeof parseTextCorpus>) => void;
    mocks.read.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = renderHook(() => useNlpDataset("background-import-test"));
    let job!: Promise<void>;
    act(() => {
      job = importDatasetFiles("background-import-test", [new NodeFile(["abc"], "rows.txt") as unknown as File]);
    });
    expect(view.result.current.busy).toBe(true);
    view.unmount();
    await act(async () => {
      finish(parseTextCorpus("rows.txt", "abc"));
      await job;
    });
    const next = renderHook(() => useNlpDataset("background-import-test"));
    expect(next.result.current.records[0].text).toBe("abc");
    expect(next.result.current.files[0].sha256).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(next.result.current.busy).toBe(false);
  });
  it("does not partially append a failed multi-file import", async () => {
    vi.stubGlobal("crypto", webcrypto);
    setDatasetFiles("atomic-test", [file('{"text":"existing"}')]);
    mocks.read.mockResolvedValueOnce(parseTextCorpus("new.txt", "new")).mockRejectedValueOnce(new Error("bad parquet"));
    await importDatasetFiles("atomic-test", [
      new NodeFile(["new"], "new.txt"),
      new NodeFile(["bad"], "bad.parquet"),
    ] as unknown as File[]);
    const view = renderHook(() => useNlpDataset("atomic-test"));
    expect(view.result.current.files).toHaveLength(1);
    expect(view.result.current.error).toBe("bad parquet");
  });
});
