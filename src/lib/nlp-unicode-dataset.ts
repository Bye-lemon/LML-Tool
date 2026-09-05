import type { DatasetManifest, DatasetRecord } from "./nlp-dataset";
import { unicodeFlags, type NormalizationForm } from "./nlp-unicode";

export const UNICODE_DATASET_BUDGET = 4 * 1024 * 1024;
export const NORMALIZATIONS: NormalizationForm[] = ["NFC", "NFD", "NFKC", "NFKD"];
export interface UnicodeDatasetRow {
  record: DatasetRecord;
  status: "ok" | "invalid" | "too-long" | "budget";
  characters: number;
  bytes: number;
  empty: boolean;
  flags: Record<string, number>;
  changed: NormalizationForm[];
  positions: { offset: number; character: string; flags: string[] }[];
}
export interface UnicodeDatasetReport {
  version: 1;
  manifest: DatasetManifest;
  rows: UnicodeDatasetRow[];
  summary: {
    selected: number;
    success: number;
    invalid: number;
    tooLong: number;
    unscanned: number;
    empty: number;
    characters: number;
    bytes: number;
    normalizationChanges: Record<NormalizationForm, number>;
  };
  distribution: { character: string; count: number; documents: number; flags: string[] }[];
  uniqueCodepoints: number;
  collisions: {
    form: NormalizationForm;
    keys: string[];
    distinctOriginals: number;
    records: number;
    preview: string;
  }[];
  collisionGroups: Record<NormalizationForm, number>;
  runtimeMs: number;
}

export function analyzeUnicodeDataset(records: DatasetRecord[], manifest: DatasetManifest): UnicodeDatasetReport {
  if (records.length > 5000) throw new Error("最多检查 5,000 条入选记录");
  const start = performance.now();
  const frequency = new Map<string, { count: number; documents: number; flags: string[] }>();
  const normalizations = Object.fromEntries(
    NORMALIZATIONS.map((form) => [form, new Map<string, { keys: string[]; originals: Set<string>; count: number }>()]),
  ) as Record<NormalizationForm, Map<string, { keys: string[]; originals: Set<string>; count: number }>>;
  const summary: UnicodeDatasetReport["summary"] = {
    selected: records.length,
    success: 0,
    invalid: 0,
    tooLong: 0,
    unscanned: 0,
    empty: 0,
    characters: 0,
    bytes: 0,
    normalizationChanges: { NFC: 0, NFD: 0, NFKC: 0, NFKD: 0 },
  };
  let used = 0;
  const encoder = new TextEncoder();
  const rows: UnicodeDatasetRow[] = records.map((record) => {
    const row: UnicodeDatasetRow = {
      record,
      status: "ok",
      characters: 0,
      bytes: 0,
      empty: false,
      flags: {},
      changed: [],
      positions: [],
    };
    if (record.error || record.text === null) {
      summary.invalid++;
      row.status = "invalid";
      return row;
    }
    if (record.text.length > 64000) {
      summary.tooLong++;
      row.status = "too-long";
      return row;
    }
    if (used + record.text.length > UNICODE_DATASET_BUDGET) {
      summary.unscanned++;
      row.status = "budget";
      return row;
    }
    used += record.text.length;
    summary.success++;
    row.empty = !record.text.trim();
    if (row.empty) summary.empty++;
    row.bytes = encoder.encode(record.text).length;
    summary.bytes += row.bytes;
    const document = new Set<string>();
    let offset = 0;
    for (const character of record.text) {
      const entry = frequency.get(character) ?? { count: 0, documents: 0, flags: unicodeFlags(character) };
      entry.count++;
      if (!document.has(character)) {
        document.add(character);
        entry.documents++;
      }
      frequency.set(character, entry);
      row.characters++;
      for (const flag of entry.flags) row.flags[flag] = (row.flags[flag] ?? 0) + 1;
      if (entry.flags.length && row.positions.length < 12 && !/^[ \t\r\n]$/.test(character))
        row.positions.push({ offset, character, flags: entry.flags });
      offset += character.length;
    }
    summary.characters += row.characters;
    for (const form of NORMALIZATIONS) {
      const text: string = record.text.normalize(form);
      if (text !== record.text) {
        row.changed.push(form);
        summary.normalizationChanges[form]++;
      }
      const group = normalizations[form].get(text) ?? { keys: [], originals: new Set<string>(), count: 0 };
      group.count++;
      if (group.keys.length < 20) group.keys.push(record.key);
      group.originals.add(record.text);
      normalizations[form].set(text, group);
    }
    return row;
  });
  const collisions: UnicodeDatasetReport["collisions"] = [];
  const collisionGroups = { NFC: 0, NFD: 0, NFKC: 0, NFKD: 0 };
  for (const form of NORMALIZATIONS)
    for (const [normalized, group] of normalizations[form])
      if (group.originals.size > 1) {
        collisionGroups[form]++;
        if (collisions.length < 200)
          collisions.push({
            form,
            keys: group.keys,
            records: group.count,
            distinctOriginals: group.originals.size,
            preview: normalized.slice(0, 200),
          });
      }
  return {
    version: 1,
    manifest,
    rows,
    summary,
    distribution: [...frequency]
      .map(([character, value]) => ({ character, ...value }))
      .sort((a, b) => b.count - a.count || a.character.codePointAt(0)! - b.character.codePointAt(0)!)
      .slice(0, 500),
    uniqueCodepoints: frequency.size,
    collisions,
    collisionGroups,
    runtimeMs: performance.now() - start,
  };
}
