import {
  type SshBlock,
  type SshConfigDocument,
  type SshDirective,
  type SshHostBlock,
  type SshHostDraft,
} from "./model";
import { parseSshConfig } from "./parse";

/** 替换某个主机块的第一个指定指令；缺失时追加到块末尾。 */
export function setHostField(text: string, hostIndex: number, key: string, rawValue: string): string {
  const document = parseSshConfig(text);
  const host = document.hosts[hostIndex];
  if (!host || host.hasContinuation) return text;

  const value = sanitizeValue(rawValue);
  const occurrences = host.directives.filter((directive) => directive.lowerKey === key.toLowerCase());
  const lines: Array<string | null> = document.lines.slice();

  if (!value) {
    if (!occurrences.length) return text;
    for (const directive of occurrences) lines[directive.line] = null;
    return joinLines(document, lines);
  }

  if (occurrences.length) {
    const directive = occurrences[0];
    const original = document.lines[directive.line];
    const match = /^(\s*[A-Za-z][A-Za-z0-9]*)(\s*=\s*|\s+)/.exec(original);
    lines[directive.line] = match ? match[1] + match[2] + value : "  " + directive.key + " " + value;
    return joinLines(document, lines);
  }

  const style = blockStyle(document, host);
  const insertAt = host.directives.length ? host.directives[host.directives.length - 1].line + 1 : host.headerLine + 1;
  lines.splice(insertAt, 0, style.indent + key + style.separator + value);
  return joinLines(document, lines);
}

/** 修改 Host 行的模式列表；空列表视为无效输入，保持原文。 */
export function setHostPatterns(text: string, hostIndex: number, patterns: string[]): string {
  const cleaned = patterns.map((pattern) => pattern.trim()).filter(Boolean);
  if (!cleaned.length) return text;
  const document = parseSshConfig(text);
  const host = document.hosts[hostIndex];
  if (!host) return text;
  const lines = document.lines.slice();
  const indent = /^\s*/.exec(document.lines[host.headerLine])?.[0] ?? "";
  lines[host.headerLine] = indent + "Host " + cleaned.join(" ");
  return joinLines(document, lines);
}

/** 追加一个主机块；返回新的文本与最终别名。 */
export function appendHost(text: string, draft: SshHostDraft): { text: string; alias: string } {
  const patterns = draft.patterns.map((pattern) => pattern.trim()).filter(Boolean);
  if (!patterns.length) return { text, alias: "" };

  const blockLines = ["Host " + patterns.join(" ")];
  const push = (key: string, value: string | undefined) => {
    const cleaned = sanitizeValue(value);
    if (cleaned) blockLines.push("  " + key + " " + cleaned);
  };
  push("HostName", draft.hostName);
  push("User", draft.user);
  push("Port", draft.port);
  push("IdentityFile", draft.identityFile);
  push("ProxyJump", draft.proxyJump);

  return {
    text: appendBlock(text, blockLines),
    alias: patterns[0],
  };
}

/** 删除主机块：保留块前的注释和块后的空行/注释，删除块内的行。 */
export function removeHost(text: string, hostIndex: number): string {
  const document = parseSshConfig(text);
  const host = document.hosts[hostIndex];
  if (!host) return text;

  const start = host.headerLine;
  const end = blockEnd(document, host);
  const lines = document.lines.slice();
  lines.splice(start, end - start);

  if (start > 0 && lines[start - 1]?.trim() === "" && lines[start]?.trim() === "") {
    lines.splice(start, 1);
  } else if (start === 0 && lines[0]?.trim() === "") {
    lines.shift();
  }
  return joinLines(document, lines);
}

/** 复制主机块，保留块内的注释与未知指令，只替换 Host 行。 */
export function duplicateHost(text: string, hostIndex: number): { text: string; alias: string } {
  const document = parseSshConfig(text);
  const host = document.hosts[hostIndex];
  if (!host) return { text, alias: "" };

  const alias = uniqueAlias(text, host.patterns[0] ?? "host");
  const start = host.headerLine;
  const end = blockEnd(document, host);
  const blockLines = document.lines.slice(start, end);
  const indent = /^\s*/.exec(document.lines[start])?.[0] ?? "";
  blockLines[0] = indent + "Host " + alias;

  return { text: appendBlock(text, blockLines), alias };
}

export function uniqueAlias(text: string, base: string): string {
  const document = parseSshConfig(text);
  const used = new Set(document.hosts.flatMap((host) => host.patterns.map((pattern) => pattern.toLowerCase())));
  const cleaned = sanitizeValue(base) || "host";
  if (!used.has(cleaned.toLowerCase())) return cleaned;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = cleaned + "-" + index;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return cleaned + "-" + Date.now();
}

/** 块内容结束位置（不含分隔空行），包含最后一条指令的反斜杠续行。 */
function blockEnd(document: SshConfigDocument, host: SshHostBlock): number {
  const last = host.directives[host.directives.length - 1];
  let end = last ? last.line + 1 : host.headerLine + 1;
  while (end < document.lines.length && document.lines[end - 1].endsWith("\\")) {
    end += 1;
  }
  return end;
}

function appendBlock(text: string, blockLines: string[]): string {
  let next = text;
  if (next.trim().length > 0) {
    if (!next.endsWith("\n")) next += "\n";
    if (!next.endsWith("\n\n")) next += "\n";
  }
  return next + blockLines.join("\n") + "\n";
}

function blockStyle(document: SshConfigDocument, host: SshHostBlock | SshBlock): { indent: string; separator: string } {
  const first: SshDirective | undefined = host.directives[0];
  if (!first) return { indent: "  ", separator: " " };
  const line = document.lines[first.line];
  const indent = /^\s*/.exec(line)?.[0] ?? "  ";
  const match = /^\s*[A-Za-z][A-Za-z0-9]*(\s*=\s*|\s+)/.exec(line);
  return { indent, separator: match?.[1] ?? " " };
}

function joinLines(document: SshConfigDocument, lines: Array<string | null>): string {
  const kept = lines.filter((line): line is string => line !== null);
  if (!kept.length) return "";
  return kept.join("\n") + (document.trailingNewline ? "\n" : "");
}

function sanitizeValue(value: string | undefined): string {
  return (value ?? "").replace(/[\r\n]+/g, " ").trim();
}
