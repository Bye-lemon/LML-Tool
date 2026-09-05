// One-time fixture generation: pass an installed hyparquet-writer src/index.js path.
import { pathToFileURL, URL } from "node:url";
import process from "node:process";
import { Buffer } from "node:buffer";
import { writeFileSync } from "node:fs";
const { parquetWriteBuffer } = await import(pathToFileURL(process.argv[2]).href);
const data = parquetWriteBuffer({
  codec: "SNAPPY",
  columnData: [
    { name: "text", type: "STRING", data: ["你好 👋", null, "你好 👋", "bad\uFFFD", "zero\u200Bwidth", ""] },
    { name: "id", type: "INT32", data: [1, 2, 3, 4, 5, 6] },
  ],
});
writeFileSync(new URL("./corpus-snappy.parquet", import.meta.url), Buffer.from(data));
