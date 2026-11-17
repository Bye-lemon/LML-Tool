import {
  type SshBlock,
  type SshConfigDocument,
  type SshDirective,
  type SshHostBlock,
  type SshInclude,
  type SshLineEnding,
} from "./model";

const HEADER_RE = /^\s*(Host|Match)\b(.*)$/i;
const DIRECTIVE_RE = /^\s*([A-Za-z][A-Za-z0-9]*)(?:[ \t]*=[ \t]*|[ \t]+)(.*)$/;

/** 统一成 LF，并记住原始换行风格；保存时按原样写回。 */
export function normalizeSshConfig(raw: string): { text: string; eol: SshLineEnding } {
  return {
    text: raw.replace(/\r\n?/g, "\n"),
    eol: raw.includes("\r\n") ? "\r\n" : "\n",
  };
}

export function parseSshConfig(raw: string): SshConfigDocument {
  const { text, eol } = normalizeSshConfig(raw);
  const trailingNewline = text.endsWith("\n");
  const body = trailingNewline ? text.slice(0, -1) : text;
  const lines = text.length === 0 ? [] : body.split("\n");

  const blocks: SshBlock[] = [];
  let current: SshBlock = {
    kind: "global",
    id: "global-0",
    startLine: 0,
    headerLine: null,
    endLine: lines.length,
    header: "",
    patterns: [],
    directives: [],
    hasContinuation: false,
  };
  blocks.push(current);
  let continuation = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (continuation) {
      current.hasContinuation = true;
      continuation = line.endsWith("\\");
      continue;
    }

    if (!line.trimStart().startsWith("#")) {
      const header = HEADER_RE.exec(line);
      if (header) {
        current.endLine = index;
        const kind = header[1].toLowerCase() === "host" ? "host" : "match";
        current = {
          kind,
          id: kind + "-" + index,
          startLine: index,
          headerLine: index,
          endLine: lines.length,
          header: line.trim(),
          patterns: splitPatterns(header[2].trim()),
          directives: [],
          hasContinuation: false,
        };
        blocks.push(current);
        continue;
      }
    }

    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;

    const directive = parseDirective(line, index);
    if (!directive) continue;
    current.directives.push(directive);
    continuation = line.endsWith("\\");
  }

  current.endLine = lines.length;

  const hosts = blocks.filter((block): block is SshHostBlock => block.kind === "host");
  const includes: SshInclude[] = blocks.flatMap((block) =>
    block.directives
      .filter((directive) => directive.lowerKey === "include")
      .map((directive) => ({ line: directive.line, value: directive.value })),
  );

  return { text, eol, lines, trailingNewline, blocks, hosts, includes };
}

export function splitPatterns(value: string): string[] {
  const tokens: string[] = [];
  let token = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (const character of value) {
    if (escaped) {
      token += character;
      escaped = false;
      continue;
    }
    if (quote === '"' && character === "\\") {
      escaped = true;
      token += character;
      continue;
    }
    if (quote) {
      if (character === quote) quote = null;
      else token += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) {
      if (token) {
        tokens.push(token);
        token = "";
      }
      continue;
    }
    token += character;
  }

  if (token) tokens.push(token);
  return tokens;
}

function parseDirective(line: string, lineIndex: number): SshDirective | null {
  const match = DIRECTIVE_RE.exec(line);
  if (!match) return null;
  return {
    key: match[1],
    lowerKey: match[1].toLowerCase(),
    value: match[2].trimEnd(),
    line: lineIndex,
  };
}
