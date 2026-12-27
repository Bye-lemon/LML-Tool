/**
 * Minimal ZIP reader/writer for OOXML packages.
 *
 * Office files are ZIP archives; the browser has no general archive API, so this
 * module implements the subset OOXML uses (stored/deflate entries, no ZIP64,
 * no encryption). Reading keeps entry metadata only and inflates on demand.
 */

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIR = 0x06054b50;
const FLAG_UTF8 = 0x0800;

export interface ZipEntryMeta {
  name: string;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

export interface ZipWriteEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index++) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function readUint16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUint32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function decodeName(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function byteStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Uint8Array.from(bytes));
      controller.close();
    },
  });
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const Stream = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream;
  if (!Stream) throw new Error("当前环境不支持解压 Office 文件（缺少 DecompressionStream）。");
  const transform = new Stream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>;
  return collectStream(byteStream(bytes).pipeThrough(transform));
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  const Stream = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
  const Unstream = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream;
  if (!Stream || !Unstream || bytes.length === 0) return null;
  try {
    const transform = new Stream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>;
    return await collectStream(byteStream(bytes).pipeThrough(transform));
  } catch {
    return null;
  }
}

/** An opened OOXML archive. Entry bytes are inflated lazily. */
export class ZipArchive {
  readonly entries: ZipEntryMeta[];
  private readonly bytes: Uint8Array;
  private readonly byName: Map<string, ZipEntryMeta>;
  private readonly cache = new Map<string, Uint8Array>();

  private constructor(bytes: Uint8Array, entries: ZipEntryMeta[]) {
    this.bytes = bytes;
    this.entries = entries;
    this.byName = new Map(entries.map((entry) => [entry.name, entry]));
  }

  static async read(bytes: Uint8Array): Promise<ZipArchive> {
    if (bytes.length < 22) throw new Error("文件不是有效的 Office 文档（ZIP 头不完整）。");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    const floor = Math.max(0, bytes.length - 0xffff - 22);
    for (let offset = bytes.length - 22; offset >= floor; offset--) {
      if (readUint32(view, offset) === END_OF_CENTRAL_DIR) {
        eocd = offset;
        break;
      }
    }
    if (eocd < 0) throw new Error("文件不是有效的 Office 文档（未找到 ZIP 目录）。");
    const count = readUint16(view, eocd + 10);
    const directoryOffset = readUint32(view, eocd + 16);
    if (directoryOffset >= bytes.length) throw new Error("Office 文档的 ZIP 目录已损坏。");

    const entries: ZipEntryMeta[] = [];
    let cursor = directoryOffset;
    for (let index = 0; index < count; index++) {
      if (cursor + 46 > bytes.length || readUint32(view, cursor) !== CENTRAL_HEADER) {
        throw new Error("Office 文档的 ZIP 目录已损坏。");
      }
      const method = readUint16(view, cursor + 10);
      const crc = readUint32(view, cursor + 16);
      const compressedSize = readUint32(view, cursor + 20);
      const uncompressedSize = readUint32(view, cursor + 24);
      const nameLength = readUint16(view, cursor + 28);
      const extraLength = readUint16(view, cursor + 30);
      const commentLength = readUint16(view, cursor + 32);
      const localOffset = readUint32(view, cursor + 42);
      const name = decodeName(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
      entries.push({ name, method, crc32: crc, compressedSize, uncompressedSize, localOffset });
      cursor += 46 + nameLength + extraLength + commentLength;
    }
    return new ZipArchive(bytes, entries);
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  names(): string[] {
    return this.entries.map((entry) => entry.name);
  }

  metadata(name: string): ZipEntryMeta | undefined {
    return this.byName.get(name);
  }

  async read(name: string): Promise<Uint8Array> {
    const cached = this.cache.get(name);
    if (cached) return cached;
    const entry = this.byName.get(name);
    if (!entry) throw new Error(`Office 文档缺少部件：${name}`);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    if (entry.localOffset + 30 > this.bytes.length || readUint32(view, entry.localOffset) !== LOCAL_HEADER) {
      throw new Error(`Office 文档部件损坏：${name}`);
    }
    const nameLength = readUint16(view, entry.localOffset + 26);
    const extraLength = readUint16(view, entry.localOffset + 28);
    const start = entry.localOffset + 30 + nameLength + extraLength;
    const end = start + entry.compressedSize;
    if (start < entry.localOffset + 30 || end < start || end > this.bytes.length) {
      throw new Error(`Office 文档部件损坏（数据越界）：${name}`);
    }
    const compressed = this.bytes.subarray(start, end);
    let data: Uint8Array;
    if (entry.method === 0) data = compressed;
    else if (entry.method === 8) data = await inflateRaw(compressed);
    else throw new Error(`不支持的 ZIP 压缩方式（${entry.method}）：${name}`);
    if (crc32(data) !== entry.crc32) {
      throw new Error(`Office 文档部件校验失败（CRC32 不匹配）：${name}`);
    }
    this.cache.set(name, data);
    return data;
  }

  async text(name: string): Promise<string> {
    return new TextDecoder("utf-8").decode(await this.read(name));
  }
}

function dosDateTime(date: Date): { time: number; date: number } {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: day };
}

function uint16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function uint32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

/** Write entries back as a valid ZIP archive. Uses deflate when available. */
export async function writeZip(entries: ZipWriteEntry[]): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const now = dosDateTime(new Date());
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const deflated = await deflateRaw(data);
    const useDeflate = deflated !== null && deflated.length < data.length;
    const payload = useDeflate ? deflated! : data;
    const method = useDeflate ? 8 : 0;

    const local = new Uint8Array([
      ...uint32(LOCAL_HEADER),
      ...uint16(20),
      ...uint16(FLAG_UTF8),
      ...uint16(method),
      ...uint16(now.time),
      ...uint16(now.date),
      ...uint32(crc),
      ...uint32(payload.length),
      ...uint32(data.length),
      ...uint16(name.length),
      ...uint16(0),
      ...name,
    ]);
    chunks.push(local, payload);

    central.push(
      new Uint8Array([
        ...uint32(CENTRAL_HEADER),
        ...uint16(20),
        ...uint16(20),
        ...uint16(FLAG_UTF8),
        ...uint16(method),
        ...uint16(now.time),
        ...uint16(now.date),
        ...uint32(crc),
        ...uint32(payload.length),
        ...uint32(data.length),
        ...uint16(name.length),
        ...uint16(0),
        ...uint16(0),
        ...uint16(0),
        ...uint16(0),
        ...uint32(0),
        ...uint32(offset),
        ...name,
      ]),
    );

    offset += local.length + payload.length;
  }

  const centralSize = central.reduce((total, chunk) => total + chunk.length, 0);
  const end = new Uint8Array([
    ...uint32(END_OF_CENTRAL_DIR),
    ...uint16(0),
    ...uint16(0),
    ...uint16(entries.length),
    ...uint16(entries.length),
    ...uint32(centralSize),
    ...uint32(offset),
    ...uint16(0),
  ]);

  const total = offset + centralSize + end.length;
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of [...chunks, ...central, end]) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}
