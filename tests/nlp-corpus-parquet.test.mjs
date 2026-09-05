// @vitest-environment node
import { readFileSync } from "node:fs";
import { File } from "node:buffer";
import { URL } from "node:url";
import { expect, it } from "vitest";
import { readCorpusFile, inspectCorpus } from "../src/lib/nlp-corpus.ts";

it("reads a real SNAPPY Parquet fixture with unicode, nullable text and numeric columns", async () => {
  const bytes = readFileSync(new URL("./fixtures/corpus-snappy.parquet", import.meta.url));
  expect(bytes.subarray(0, 4).toString()).toBe("PAR1");
  const data = await readCorpusFile(new File([bytes], "real.parquet"));
  expect(data.fields).toEqual(["text", "id"]);
  expect(data.rows[0].values.text).toBe("你好 👋");
  expect(data.total).toBe(6);
  expect(inspectCorpus([{ data, field: "text" }])).toMatchObject({
    scanned: 6,
    empty: 2,
    duplicate: 1,
    replacement: 1,
    invisible: 1,
  });
  expect(inspectCorpus([{ data, field: "id" }]).nonText).toBe(6);
});
