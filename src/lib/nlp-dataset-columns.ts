import { datasetFingerprint, jsonDataset, type useNlpDataset } from "./nlp-dataset";

/** Project two columns from one selected record set. Never filter/reindex missing rows. */
export function projectDatasetColumn(dataset: ReturnType<typeof useNlpDataset>, field: string) {
  const parseErrors = new Map<string, string | undefined>(
    dataset.files.flatMap((file, i) => file.data.rows.map((row) => [`${i}:${row.line}`, row.error] as const)),
  );
  const records = dataset.records.map((row) => ({
    ...row,
    id: row.key,
    text: typeof row.values[field] === "string" ? (row.values[field] as string) : null,
    error:
      parseErrors.get(row.key) ?? (typeof row.values[field] === "string" ? null : `字段 ${field} 缺失或不是字符串`),
  }));
  return {
    ...dataset,
    records,
    manifest: {
      ...dataset.manifest,
      fingerprint: datasetFingerprint(
        jsonDataset({ source: dataset.manifest.fingerprint, field, pairing: "source-row" }),
      ),
      inputFiles: dataset.manifest.inputFiles.map((file) => ({ ...file, field, idField: "源文件行号" })),
      selection: dataset.manifest.selection.map((row) => ({ ...row, id: row.key })),
    },
  };
}
