export type SshLineEnding = "\n" | "\r\n";

export type SshBlockKind = "global" | "host" | "match";

export type SshIssueSeverity = "error" | "warning" | "info";

export type SshIssueCode = "empty-host" | "duplicate-alias" | "invalid-port" | "multiple-identity" | "continuation";

export interface SshIssue {
  code: SshIssueCode;
  severity: SshIssueSeverity;
  message: string;
  /** 1-based line number for display and host highlighting. */
  line?: number;
}

export interface SshDirective {
  key: string;
  lowerKey: string;
  value: string;
  /** 0-based line index in SshConfigDocument.lines. */
  line: number;
}

export interface SshInclude {
  line: number;
  value: string;
}

export interface SshBlock {
  kind: SshBlockKind;
  id: string;
  startLine: number;
  headerLine: number | null;
  endLine: number;
  header: string;
  patterns: string[];
  directives: SshDirective[];
  /** 块内存在反斜杠续行；表单编辑会跳过该块。 */
  hasContinuation: boolean;
}

export interface SshHostBlock extends SshBlock {
  kind: "host";
  headerLine: number;
}

export interface SshConfigDocument {
  /** LF-normalized text. */
  text: string;
  eol: SshLineEnding;
  lines: string[];
  trailingNewline: boolean;
  blocks: SshBlock[];
  hosts: SshHostBlock[];
  includes: SshInclude[];
}

export interface SshHostDraft {
  patterns: string[];
  hostName?: string;
  user?: string;
  port?: string;
  identityFile?: string;
  proxyJump?: string;
}

export function isHostBlock(block: SshBlock): block is SshHostBlock {
  return block.kind === "host";
}

export function directiveOf(block: SshBlock, key: string): SshDirective | undefined {
  const lowerKey = key.toLowerCase();
  return block.directives.find((directive) => directive.lowerKey === lowerKey);
}

export function directivesOf(block: SshBlock, key: string): SshDirective[] {
  const lowerKey = key.toLowerCase();
  return block.directives.filter((directive) => directive.lowerKey === lowerKey);
}

export function hostLabel(block: SshHostBlock): string {
  return block.patterns.join(" ") || "(未命名)";
}

export function hostKey(block: SshHostBlock): string {
  return block.patterns.join(" ");
}

export function isWildcardPattern(pattern: string): boolean {
  return pattern.startsWith("!") || pattern.includes("*") || pattern.includes("?");
}

export function parsePortValue(value: string | undefined | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const port = Number(trimmed);
  return port >= 1 && port <= 65535 ? port : null;
}
