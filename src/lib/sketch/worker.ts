import { createIndex, deserializeIndex, match, matchById, serializeIndex, type SketchIndex } from "sketch-svg-match";
import { groupMatches, type SketchCatalogView } from "./group";
import { glyphKey } from "./glyph";
import { formatSketchMeta, parseSketchMeta, parseSketchPack } from "./pack";
import type { SketchMatch, SketchStyleFilter, WorkerRequest, WorkerResponse } from "./types";

type Catalog = SketchCatalogView & { index: SketchIndex };

const catalogs = new Map<string, Catalog>();

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
};

function reply(message: WorkerResponse, transfer: Transferable[] = []) {
  scope.postMessage(message, transfer);
}

function group(hits: readonly { id: string; score: number }[], style: SketchStyleFilter, limit: number) {
  return groupMatches(hits, catalogs, style, limit);
}

function build(request: Extract<WorkerRequest, { type: "build" }>) {
  const entries = parseSketchPack(new TextDecoder().decode(request.pack));
  if (!entries.length) throw new Error("图标包为空");
  const styles = new Map<string, string>();
  const glyphs = new Map<string, string[]>();
  const source: { id: string; svg: string }[] = new Array(entries.length);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    source[index] = { id: `${request.collection}:${entry.name}`, svg: entry.svg };
    styles.set(entry.name, entry.style);
    const glyph = glyphKey(entry.name);
    const names = glyphs.get(glyph);
    if (names) names.push(entry.name);
    else glyphs.set(glyph, [entry.name]);
  }
  const index = createIndex(source, { extractContours: true });
  catalogs.set(request.collection, { index, styles, glyphs });
  const buffer = serializeIndex(index);
  reply({ type: "built", rid: request.rid, index: buffer, meta: formatSketchMeta(styles) }, [buffer]);
}

function load(request: Extract<WorkerRequest, { type: "load" }>) {
  const styles = parseSketchMeta(request.meta);
  const glyphs = new Map<string, string[]>();
  for (const name of styles.keys()) {
    const glyph = glyphKey(name);
    const names = glyphs.get(glyph);
    if (names) names.push(name);
    else glyphs.set(glyph, [name]);
  }
  catalogs.set(request.collection, { index: deserializeIndex(request.index), styles, glyphs });
  reply({ type: "loaded", rid: request.rid });
}

function query(request: Extract<WorkerRequest, { type: "query" }>): { matches: SketchMatch[]; ms: number } {
  const indexes = [...catalogs.values()].map((catalog) => catalog.index);
  if (!indexes.length) return { matches: [], ms: 0 };
  const started = performance.now();
  const hits = match(indexes, request.strokes, { limit: Math.min(request.limit * 6, 1200) });
  return { matches: group(hits, request.style, request.limit), ms: performance.now() - started };
}

function similar(request: Extract<WorkerRequest, { type: "similar" }>): { matches: SketchMatch[]; ms: number } {
  const indexes = [...catalogs.values()].map((catalog) => catalog.index);
  if (!indexes.length) return { matches: [], ms: 0 };
  const started = performance.now();
  const hits = matchById(indexes, request.id, { limit: Math.min(request.limit * 6, 1200) });
  return { matches: group(hits, request.style, request.limit), ms: performance.now() - started };
}

scope.onmessage = (event) => {
  const request = event.data;
  try {
    if (request.type === "build") build(request);
    else if (request.type === "load") load(request);
    else {
      const result = request.type === "query" ? query(request) : similar(request);
      reply({ type: "matches", rid: request.rid, matches: result.matches, ms: result.ms });
    }
  } catch (error) {
    reply({ type: "error", rid: request.rid, message: error instanceof Error ? error.message : String(error) });
  }
};
