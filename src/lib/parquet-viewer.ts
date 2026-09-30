import type { FileMetaData, SchemaElement } from "hyparquet";

export interface ParquetColumnInfo {
  name: string;
  type: string;
  logicalType: string;
  nullable: boolean;
  chunks: number;
  compressed: number;
  uncompressed: number;
  nulls: number;
  min?: unknown;
  max?: unknown;
}

export interface ParquetMediaValue {
  bytes: Uint8Array;
  mime: string;
  kind: "image" | "audio";
  extension: string;
}

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value) && value.length && value.every((part) => Number.isInteger(part) && part >= 0 && part <= 255))
    return Uint8Array.from(value);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["bytes", "data", "buffer"]) {
      const bytes = asBytes(record[key]);
      if (bytes) return bytes;
    }
  }
  return null;
}

function looksLike(bytes: Uint8Array, offset: number, signature: string): boolean {
  return Array.from(signature).every((character, index) => bytes[offset + index] === character.charCodeAt(0));
}

export function parquetMediaValue(value: unknown, columnName: string): ParquetMediaValue | null {
  const bytes = asBytes(value);
  if (!bytes?.length) return null;
  const hint = columnName.toLowerCase();
  const imageHint = /image|photo|picture|thumbnail|^img$/.test(hint);
  const audioHint = /audio|sound|speech|voice|waveform|^wav$/.test(hint);
  let mime = "";
  if (looksLike(bytes, 0, "\x89PNG\r\n\x1a\n")) mime = "image/png";
  else if (looksLike(bytes, 0, "\xff\xd8\xff")) mime = "image/jpeg";
  else if (looksLike(bytes, 0, "GIF8")) mime = "image/gif";
  else if (looksLike(bytes, 0, "RIFF") && looksLike(bytes, 8, "WEBP")) mime = "image/webp";
  else if (looksLike(bytes, 0, "BM")) mime = "image/bmp";
  else if (looksLike(bytes, 4, "ftypavif")) mime = "image/avif";
  else if (looksLike(bytes, 0, "RIFF") && looksLike(bytes, 8, "WAVE")) mime = "audio/wav";
  else if (looksLike(bytes, 0, "OggS")) mime = "audio/ogg";
  else if (looksLike(bytes, 0, "fLaC")) mime = "audio/flac";
  else if (looksLike(bytes, 0, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) mime = "audio/mpeg";
  else if (looksLike(bytes, 4, "ftypM4A")) mime = "audio/mp4";
  else if (imageHint) mime = "image/jpeg";
  else if (audioHint) mime = "audio/mpeg";
  else return null;
  const kind = mime.startsWith("image/") ? "image" : "audio";
  const extension = mime.split("/")[1].replace("jpeg", "jpg").replace("mpeg", "mp3");
  return { bytes, mime, kind, extension };
}

export function formatBytes(value: number | bigint): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${size.toFixed(size >= 10 ? 1 : 2)} ${units[unit]}`;
}

export function formatCell(value: unknown): string {
  if (value == null) return "NULL";
  if (value instanceof Uint8Array) return `Binary · ${formatBytes(value.byteLength)}`;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function logicalType(field: SchemaElement): string {
  return field.logical_type?.type ?? field.converted_type ?? "";
}

export function parquetColumns(metadata: FileMetaData): ParquetColumnInfo[] {
  const leaves = metadata.schema.filter((field) => field.type);
  return leaves.map((field) => {
    const name =
      metadata.row_groups
        .flatMap((group) => group.columns)
        .find((chunk) => chunk.meta_data?.path_in_schema.at(-1) === field.name)
        ?.meta_data?.path_in_schema.join(".") ?? field.name;
    const chunks = metadata.row_groups
      .flatMap((group) => group.columns)
      .filter((chunk) => chunk.meta_data?.path_in_schema.join(".") === name);
    const stats = chunks.map((chunk) => chunk.meta_data?.statistics).filter(Boolean);
    return {
      name,
      type: field.type ?? "GROUP",
      logicalType: logicalType(field),
      nullable: field.repetition_type !== "REQUIRED",
      chunks: chunks.length,
      compressed: chunks.reduce((sum, chunk) => sum + Number(chunk.meta_data?.total_compressed_size ?? 0), 0),
      uncompressed: chunks.reduce((sum, chunk) => sum + Number(chunk.meta_data?.total_uncompressed_size ?? 0), 0),
      nulls: stats.reduce((sum, item) => sum + Number(item?.null_count ?? 0), 0),
      min:
        stats.find((item) => item?.min_value !== undefined)?.min_value ??
        stats.find((item) => item?.min !== undefined)?.min,
      max:
        stats.find((item) => item?.max_value !== undefined)?.max_value ??
        stats.find((item) => item?.max !== undefined)?.max,
    };
  });
}

export function createSqlSchema(metadata: FileMetaData, tableName: string): string {
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const columns = parquetColumns(metadata).map((column) => {
    const type =
      column.logicalType === "STRING" || column.logicalType === "UTF8"
        ? "VARCHAR"
        : column.type === "BOOLEAN"
          ? "BOOLEAN"
          : ["INT32", "INT64"].includes(column.type)
            ? "BIGINT"
            : ["FLOAT", "DOUBLE"].includes(column.type)
              ? "DOUBLE"
              : "BLOB";
    return `  ${quote(column.name)} ${type}${column.nullable ? "" : " NOT NULL"}`;
  });
  return `CREATE TABLE ${quote(tableName.replace(/\.parquet$/i, "") || "parquet_data")} (\n${columns.join(",\n")}\n);`;
}

export function stringifyParquetMetadata(metadata: FileMetaData) {
  return JSON.stringify(metadata, (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value), 2);
}
