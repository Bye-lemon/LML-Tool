export type PatternMethod = "kmp" | "aho" | "glob";
export type PatternOverlap = "all" | "leftmost-first" | "leftmost-longest";
export interface PatternDefinition {
  id: string;
  label: string;
  pattern: string;
}
export interface PatternRequest {
  text: string;
  method: PatternMethod;
  patternSource: string;
  patternFormat: "lines" | "json";
  overlap: PatternOverlap;
  ignoreAsciiCase: boolean;
}
export interface PatternMatch {
  patternIndex: number;
  start: number;
  end: number;
  line: number;
}
export interface PatternResult {
  patterns: PatternDefinition[];
  matches: PatternMatch[];
  perPattern: { id: string; candidates: number; retained: number; first: number | null }[];
  stats: {
    candidates: number;
    retained: number;
    coveredUnits: number;
    textUnits: number;
    compileMs: number;
    searchMs: number;
    resolveMs: number;
    searchSteps: number;
    states: number;
  };
}
export const PATTERN_LIMITS = {
  text: 1048576,
  source: 65536,
  patterns: 256,
  pattern: 2048,
  totalPatternUnits: 32768,
  candidates: 20000,
} as const;

export function parsePatternSet(source: string, format: PatternRequest["patternFormat"]): PatternDefinition[] {
  if (source.length > PATTERN_LIMITS.source) throw new Error("模式集合最多 65,536 个 UTF-16 单元。");
  let rows: unknown[];
  if (format === "lines")
    rows = source
      .replace(/^\uFEFF/u, "")
      .split(/\r\n|\n|\r/)
      .filter((line) => line.length > 0);
  else {
    let value: unknown;
    try {
      value = JSON.parse(source);
    } catch {
      throw new Error("模式集合不是有效 JSON。");
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      if (record.version !== 1 || !Array.isArray(record.patterns))
        throw new Error("JSON 对象需要 version: 1 和 patterns 数组。");
      value = record.patterns;
    }
    if (!Array.isArray(value))
      throw new Error("JSON 模式集合须为字符串数组、{id, pattern, label?} 数组或 version: 1 的 patterns 对象。");
    rows = value;
  }
  if (!rows.length || rows.length > PATTERN_LIMITS.patterns) throw new Error("模式集合需要 1–256 个非空模式。");
  const ids = new Set<string>();
  let units = 0;
  return rows.map((value, index) => {
    const row = typeof value === "string" ? { pattern: value } : value;
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`模式 ${index + 1} 格式无效。`);
    const record = row as Record<string, unknown>;
    if (Object.keys(record).some((key) => !["id", "pattern", "label"].includes(key)))
      throw new Error(`模式 ${index + 1} 含不支持的字段。`);
    const pattern = record.pattern;
    const id = record.id ?? `p${index + 1}`;
    const label = record.label ?? id;
    if (typeof pattern !== "string" || !pattern.length || pattern.length > PATTERN_LIMITS.pattern)
      throw new Error(`模式 ${index + 1} 长度须为 1–2,048。`);
    if (typeof id !== "string" || !id.length || id.length > 128 || typeof label !== "string" || label.length > 128)
      throw new Error(`模式 ${index + 1} 的 ID / 标签须为不超过 128 字符的字符串。`);
    if (ids.has(id)) throw new Error(`模式 ID 重复：${id}`);
    ids.add(id);
    units += pattern.length;
    if (units > PATTERN_LIMITS.totalPatternUnits) throw new Error("所有模式的总长度最多 32,768 个 UTF-16 单元。");
    return { id, label, pattern };
  });
}

const asciiFold = (text: string) => text.replace(/[A-Z]/g, (char) => char.toLowerCase());
type Emitter = (patternIndex: number, start: number, end: number) => void;

function kmpCompile(pattern: string) {
  const prefix = new Uint32Array(pattern.length);
  for (let i = 1, j = 0; i < pattern.length; i++) {
    while (j && pattern[i] !== pattern[j]) j = prefix[j - 1];
    if (pattern[i] === pattern[j]) j++;
    prefix[i] = j;
  }
  return prefix;
}
function kmpSearch(text: string, pattern: string, prefix: Uint32Array, emit: Emitter): number {
  let steps = 0;
  for (let i = 0, j = 0; i < text.length; i++) {
    steps++;
    while (j && text[i] !== pattern[j]) {
      steps++;
      j = prefix[j - 1];
    }
    if (text[i] === pattern[j]) j++;
    if (j === pattern.length) {
      emit(0, i - pattern.length + 1, i + 1);
      j = prefix[j - 1];
    }
  }
  return steps;
}

interface AcNode {
  edges: Map<string, number>;
  failure: number;
  output: number;
  terminal: number[];
}
function acCompile(patterns: string[]): AcNode[] {
  const nodes: AcNode[] = [{ edges: new Map(), failure: 0, output: -1, terminal: [] }];
  for (const [patternIndex, pattern] of patterns.entries()) {
    let state = 0;
    // UTF-16 units preserve exact offsets, including surrogate pairs, without normalization drift.
    for (let i = 0; i < pattern.length; i++) {
      const char = pattern[i];
      let next = nodes[state].edges.get(char);
      if (next === undefined) {
        next = nodes.length;
        nodes[state].edges.set(char, next);
        nodes.push({ edges: new Map(), failure: 0, output: -1, terminal: [] });
      }
      state = next;
    }
    nodes[state].terminal.push(patternIndex);
  }
  const queue = [...nodes[0].edges.values()];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const state = queue[cursor];
    for (const [char, next] of nodes[state].edges) {
      let failure = nodes[state].failure;
      while (failure && !nodes[failure].edges.has(char)) failure = nodes[failure].failure;
      const suffix = nodes[failure].edges.get(char) ?? 0;
      nodes[next].failure = suffix;
      nodes[next].output = nodes[suffix].terminal.length ? suffix : nodes[suffix].output;
      queue.push(next);
    }
  }
  return nodes;
}
function acSearch(text: string, patterns: string[], nodes: AcNode[], emit: Emitter): number {
  let state = 0;
  let steps = 0;
  for (let i = 0; i < text.length; i++) {
    steps++;
    while (state && !nodes[state].edges.has(text[i])) {
      state = nodes[state].failure;
      steps++;
    }
    state = nodes[state].edges.get(text[i]) ?? 0;
    for (let output = state; output !== -1; output = nodes[output].output)
      for (const patternIndex of nodes[output].terminal)
        emit(patternIndex, i - patterns[patternIndex].length + 1, i + 1);
  }
  return steps;
}

/** Path glob subset: star and question stay within a segment; globstar crosses segments. */
export function compilePathGlob(pattern: string): RegExp {
  if (["[", "]", "{", "}", "!"].some((char) => pattern.includes(char)) || /[+@?*]\(/u.test(pattern))
    throw new Error("Glob 子集不支持 []、{}、!、extglob；请使用 *、**、? 与普通路径文本。");
  const path = pattern.replaceAll("\\", "/");
  let source = "^";
  for (let i = 0; i < path.length; i++) {
    if (path[i] === "*") {
      const start = i;
      while (path[i + 1] === "*") i++;
      const recursive =
        i === start + 1 && (start === 0 || path[start - 1] === "/") && (i + 1 === path.length || path[i + 1] === "/");
      if (recursive) {
        if (path[i + 1] === "/") {
          source += "(?:[\\s\\S]*/)?";
          i++;
        } else source += "[\\s\\S]*";
      } else source += "[^/]*";
    } else if (path[i] === "?") source += "[^/]";
    else source += path[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  // A plain JS $ also matches before a final line terminator; require the actual end.
  return new RegExp(`${source}(?![\\s\\S])`, "u");
}

export function resolvePatternOverlaps(candidates: PatternMatch[], overlap: PatternOverlap): PatternMatch[] {
  const ordered = [...candidates].sort(
    (a, b) =>
      a.start - b.start ||
      (overlap === "leftmost-longest" ? b.end - a.end : a.patternIndex - b.patternIndex) ||
      a.patternIndex - b.patternIndex ||
      a.end - b.end,
  );
  if (overlap === "all") return ordered;
  const retained: PatternMatch[] = [];
  let end = -1;
  for (const match of ordered)
    if (match.start >= end) {
      retained.push(match);
      end = Math.max(match.end, match.start + 1);
    }
  return retained;
}

export function runPatternMatching(request: PatternRequest): PatternResult {
  if (request.text.length > PATTERN_LIMITS.text) throw new Error("模式实验输入最多 1,048,576 个 UTF-16 单元。");
  if (
    !["kmp", "aho", "glob"].includes(request.method) ||
    !["all", "leftmost-first", "leftmost-longest"].includes(request.overlap)
  )
    throw new Error("不支持的匹配方法或重叠策略。");
  const begin = performance.now();
  const patterns = parsePatternSet(request.patternSource, request.patternFormat);
  if (request.method === "kmp" && patterns.length !== 1)
    throw new Error("KMP 单模式需要恰好 1 个模式；多模式请使用 Aho–Corasick。");
  const text = request.ignoreAsciiCase ? asciiFold(request.text) : request.text;
  const values = patterns.map((item) => (request.ignoreAsciiCase ? asciiFold(item.pattern) : item.pattern));
  const candidates: PatternMatch[] = [];
  const emit: Emitter = (patternIndex, start, end) => {
    if (candidates.length >= PATTERN_LIMITS.candidates)
      throw new Error("候选匹配超过 20,000 个。请缩小文本或模式集合；本次不返回不完整统计。");
    candidates.push({ patternIndex, start, end, line: 0 });
  };
  let states = 0;
  let searchSteps = 0;
  let searchStart = 0;
  if (request.method === "kmp") {
    const prefix = kmpCompile(values[0]);
    states = prefix.length;
    searchStart = performance.now();
    searchSteps = kmpSearch(text, values[0], prefix, emit);
  } else if (request.method === "aho") {
    const nodes = acCompile(values);
    states = nodes.length;
    searchStart = performance.now();
    searchSteps = acSearch(text, values, nodes, emit);
  } else {
    const globs = values.map(compilePathGlob);
    searchStart = performance.now();
    let offset = 0;
    for (const line of text.split("\n")) {
      const value = line.endsWith("\r") ? line.slice(0, -1) : line;
      const path = value.replaceAll("\\", "/");
      for (const [index, glob] of globs.entries()) {
        searchSteps++;
        if (glob.test(path)) emit(index, offset, offset + value.length);
      }
      offset += line.length + 1;
    }
  }
  const resolveStart = performance.now();
  const perPattern = patterns.map((pattern) => ({
    id: pattern.id,
    candidates: 0,
    retained: 0,
    first: null as number | null,
  }));
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  for (const candidate of candidates) {
    let lo = 0,
      hi = lineStarts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (lineStarts[mid] <= candidate.start) lo = mid;
      else hi = mid;
    }
    candidate.line = lo + 1;
    const stats = perPattern[candidate.patternIndex];
    stats.candidates++;
    stats.first = stats.first === null ? candidate.start : Math.min(stats.first, candidate.start);
  }
  const matches = resolvePatternOverlaps(candidates, request.overlap);
  let coveredUnits = 0,
    coveredEnd = 0;
  for (const match of matches) {
    perPattern[match.patternIndex].retained++;
    coveredUnits += Math.max(0, match.end - Math.max(coveredEnd, match.start));
    coveredEnd = Math.max(coveredEnd, match.end);
  }
  return {
    patterns,
    matches,
    perPattern,
    stats: {
      candidates: candidates.length,
      retained: matches.length,
      coveredUnits,
      textUnits: text.length,
      compileMs: searchStart - begin,
      searchMs: resolveStart - searchStart,
      resolveMs: performance.now() - resolveStart,
      searchSteps,
      states,
    },
  };
}

export function exportPatternExperiment(request: PatternRequest, result: PatternResult) {
  return JSON.stringify(
    {
      schema: "lml-pattern-experiment",
      version: 1,
      engineVersion: 1,
      offsets: "UTF-16, [start,end)",
      request,
      patterns: result.patterns,
      result,
    },
    null,
    2,
  );
}
