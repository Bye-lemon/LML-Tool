import { useCallback, useMemo, useSyncExternalStore } from "react";
import { readCorpusInWorker } from "./nlp-corpus-worker";
import type { CorpusFile } from "./nlp-corpus";

export interface DatasetFile {
  data: CorpusFile;
  field: string;
  idField: string;
  groupField: string;
  sha256?: string;
}
export interface DatasetRecord {
  key: string;
  file: string;
  line: number;
  text: string | null;
  id: string | null;
  group: string | null;
  values: Record<string, unknown>;
  error: string | null;
  raw?: string;
}
export interface DatasetConfig {
  strategy: "first" | "random" | "stratified";
  limit: number;
  seed: number;
}
export interface DatasetManifest {
  version: 1;
  fingerprint: string;
  inputFiles: {
    name: string;
    sha256: string | null;
    total: number;
    parsed: number;
    limited: boolean;
    field: string;
    idField: string;
    groupField: string;
  }[];
  sampling: DatasetConfig & { population: number; selected: number; scope: "parsed-rows" };
  selection: { key: string; file: string; line: number; id: string | null; group: string | null }[];
}
export const DATASET_LIMIT = 5000;
export const DATASET_PARSED_BYTES = 32 * 1024 * 1024;
const PREFERRED_TEXT_FIELDS = [
  "text",
  "content",
  "body",
  "sentence",
  "prompt",
  "input",
  "candidate",
  "prediction",
  "response",
  "reference",
  "completion",
  "output",
  "document",
] as const;
const ID_FIELD_PATTERN = /^(?:_?id|record[ _-]?id|row[ _-]?id|uuid)$/i;
export function defaultDatasetTextField(fields: readonly string[]): string {
  for (const preferred of PREFERRED_TEXT_FIELDS) {
    const match = fields.find((field) => field.trim().toLowerCase() === preferred);
    if (match) return match;
  }
  return fields.find((field) => field.trim() && !ID_FIELD_PATTERN.test(field.trim())) ?? fields[0] ?? "text";
}
export const jsonDataset = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? item.toString() : item));

// A change detector, not a cryptographic integrity claim. Imported files additionally carry SHA-256.
export function datasetFingerprint(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `fnv1a32-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
const scalar = (value: unknown) =>
  typeof value === "string"
    ? value.trim()
      ? value
      : null
    : (typeof value === "number" && Number.isFinite(value)) || typeof value === "bigint"
      ? String(value)
      : null;
export function normalizeDatasetConfig(config: DatasetConfig): DatasetConfig {
  return {
    strategy: ["first", "random", "stratified"].includes(config.strategy) ? config.strategy : "first",
    limit: Math.max(
      1,
      Math.min(DATASET_LIMIT, Math.floor(Number.isFinite(config.limit) ? config.limit : DATASET_LIMIT)),
    ),
    seed: Number.isFinite(config.seed) ? config.seed >>> 0 : 42,
  };
}
export function selectDatasetRecords(files: DatasetFile[], options: DatasetConfig): DatasetRecord[] {
  const config = normalizeDatasetConfig(options);
  const records = files.flatMap(({ data, field, idField, groupField }, fileIndex) =>
    data.rows.map(
      (row): DatasetRecord => ({
        key: `${fileIndex}:${row.line}`,
        file: data.name,
        line: row.line,
        text: typeof row.values[field] === "string" ? (row.values[field] as string) : null,
        id: idField ? scalar(row.values[idField]) : null,
        group: groupField ? scalar(row.values[groupField]) : null,
        values: row.values,
        error:
          row.error ??
          (typeof row.values[field] === "string"
            ? null
            : row.values[field] == null
              ? "缺少文本字段 / 空值"
              : "文本字段不是字符串"),
        ...(row.raw === undefined ? {} : { raw: row.raw }),
      }),
    ),
  );
  if (config.strategy === "first") return records.slice(0, config.limit);
  let seed = config.seed;
  const random = () => {
    seed += 0x6d2b79f5;
    let n = seed;
    n = Math.imul(n ^ (n >>> 15), n | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
  const shuffled = records.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  if (config.strategy === "random") return shuffled.slice(0, config.limit);
  const groups = new Map<string | null, DatasetRecord[]>();
  for (const row of shuffled) {
    const group = groups.get(row.group) ?? [];
    group.push(row);
    groups.set(row.group, group);
  }
  // Equal allocation, deliberately not population-proportional. Round robin has no starvation for large groups.
  const selected: DatasetRecord[] = [];
  for (let index = 0; selected.length < Math.min(config.limit, records.length); index++) {
    for (const group of groups.values())
      if (group[index] && selected.length < config.limit) selected.push(group[index]);
  }
  return selected;
}
export function buildDatasetManifest(
  files: DatasetFile[],
  config: DatasetConfig,
  records = selectDatasetRecords(files, config),
): DatasetManifest {
  const inputFiles = files.map(({ data, field, idField, groupField, sha256 }) => ({
    name: data.name,
    sha256: sha256 ?? null,
    total: data.total,
    parsed: data.rows.length,
    limited: data.limited,
    field,
    idField,
    groupField,
  }));
  return {
    version: 1,
    fingerprint: datasetFingerprint(jsonDataset({ inputFiles, config, records })),
    inputFiles,
    sampling: {
      ...normalizeDatasetConfig(config),
      population: files.reduce((n, file) => n + file.data.rows.length, 0),
      selected: records.length,
      scope: "parsed-rows",
    },
    selection: records.map(({ key, file, line, id, group }) => ({ key, file, line, id, group })),
  };
}
interface DatasetState {
  files: DatasetFile[];
  config: DatasetConfig;
  records: DatasetRecord[];
  manifest: DatasetManifest;
  busy: boolean;
  progress: string;
  error: string | null;
}
const states = new Map<string, DatasetState>();
const listeners = new Set<() => void>();
const jobs = new Map<string, AbortController>();
function stateFor(scope: string): DatasetState {
  let state = states.get(scope);
  if (!state) {
    const config: DatasetConfig = { strategy: "first", limit: DATASET_LIMIT, seed: 42 };
    state = {
      files: [],
      config,
      records: [],
      manifest: buildDatasetManifest([], config),
      busy: false,
      progress: "",
      error: null,
    };
    states.set(scope, state);
  }
  return state;
}
function publish(scope: string, patch: Partial<DatasetState>) {
  const next = { ...stateFor(scope), ...patch };
  if (patch.files || patch.config) {
    next.records = selectDatasetRecords(next.files, next.config);
    next.manifest = buildDatasetManifest(next.files, next.config, next.records);
  }
  states.set(scope, next);
  listeners.forEach((listener) => listener());
}
export function setDatasetFiles(scope: string, files: DatasetFile[]) {
  if (files.length > 10) throw new Error("每个输入最多 10 个文件");
  if (new TextEncoder().encode(jsonDataset(files)).length > DATASET_PARSED_BYTES)
    throw new Error("解析后的记录超过 32 MiB，请拆分文件或减少列");
  publish(scope, { files, error: null });
}
export async function importDatasetFiles(scope: string, files: File[]) {
  if (stateFor(scope).busy || !files.length) return;
  if (
    files.length + stateFor(scope).files.length > 10 ||
    files.reduce((n, file) => n + file.size, 0) > 128 * 1024 * 1024
  ) {
    publish(scope, { error: "每个输入最多 10 个文件，每次导入合计不超过 128 MiB" });
    return;
  }
  const controller = new AbortController();
  jobs.set(scope, controller);
  publish(scope, { busy: true, error: null });
  const additions: DatasetFile[] = [];
  try {
    for (const [index, file] of files.entries()) {
      publish(scope, { progress: `解析 ${index + 1} / ${files.length} · ${file.name}` });
      const data = await readCorpusInWorker(file, controller.signal);
      const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      if (controller.signal.aborted) throw new Error("导入已取消");
      additions.push({
        data,
        field: defaultDatasetTextField(data.fields),
        idField: data.fields.includes("id") ? "id" : "",
        groupField: "",
        sha256: Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join(""),
      });
      if (new TextEncoder().encode(jsonDataset([...stateFor(scope).files, ...additions])).length > DATASET_PARSED_BYTES)
        throw new Error("解析后的记录超过 32 MiB，请拆分文件或减少列");
    }
    setDatasetFiles(scope, [...stateFor(scope).files, ...additions]);
  } catch (error) {
    publish(scope, { error: error instanceof Error ? error.message : String(error) });
  } finally {
    jobs.delete(scope);
    publish(scope, { busy: false, progress: "" });
  }
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useNlpDataset(scope: string) {
  const get = useCallback(() => stateFor(scope), [scope]);
  const state = useSyncExternalStore(subscribe, get, get);
  return useMemo(
    () => ({
      ...state,
      setFiles: (files: DatasetFile[]) => setDatasetFiles(scope, files),
      setConfig: (config: Partial<DatasetConfig>) =>
        publish(scope, { config: normalizeDatasetConfig({ ...stateFor(scope).config, ...config }) }),
      importFiles: (files: File[]) => importDatasetFiles(scope, files),
      cancel: () => jobs.get(scope)?.abort(),
      clear: () => {
        if (!stateFor(scope).busy) publish(scope, { files: [], error: null });
      },
    }),
    [state, scope],
  );
}
