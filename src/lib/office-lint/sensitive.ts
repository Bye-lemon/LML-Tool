/**
 * Local heuristics for client info in Office documents.
 *
 * The rules that use this module only warn: they never rewrite the document,
 * so a false positive costs a glance rather than a lost page. Patterns are
 * intentionally narrow (ASCII e-mail, mainland China and Japan phone shapes,
 * company suffixes) and every reported value is masked before it reaches a
 * report.
 */

export type SensitiveKind = "email" | "phone" | "company";

export interface SensitiveMatch {
  kind: SensitiveKind;
  value: string;
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CHINA_MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const CHINA_LANDLINE_PATTERN = /(?<!\d)0\d{2,3}-?\d{7,8}(?!\d)/g;
const JAPAN_PHONE_PATTERN = /(?<!\d)0\d{1,4}-?\d{1,4}-?\d{4}(?!\d)/g;

/** Longest alternatives first so 「股份有限公司」 wins over 「有限公司」. */
const COMPANY_PATTERN =
  /株式会社|有限责任公司|股份有限公司|有限公司|\bInc\b\.?|\bLtd\b\.?|\bLLC\b|\bCorp\b\.?|\bGmbH\b/gi;

const COMPANY_NAME_LIMIT = 20;
/** Sentence punctuation, brackets, markup characters and line breaks end a company name. */
const COMPANY_NAME_STOP = /[。、，,；;：:！!？?…·「」『』【】[\]（）()<>《》"'“”‘’.\n\r\t/\\|@#$%^*+=~`^]/;

interface LocatedMatch extends SensitiveMatch {
  index: number;
}

function collectPattern(text: string, pattern: RegExp, kind: SensitiveKind, matches: LocatedMatch[]): void {
  pattern.lastIndex = 0;
  let found: RegExpExecArray | null;
  while ((found = pattern.exec(text)) !== null) {
    if (found[0].length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    matches.push({ index: found.index, kind, value: found[0] });
  }
}

function isHiragana(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code >= 0x3040 && code <= 0x309f;
}

function isCompanyNameChar(char: string): boolean {
  // Spaces separate the name from the suffix ("Acme Inc."); punctuation, line
  // breaks and Japanese particles do not belong to a company name.
  return !COMPANY_NAME_STOP.test(char) && !isHiragana(char);
}

/** Up to 20 contiguous non-punctuation characters immediately before `end`. */
function companyNameBefore(text: string, end: number): string {
  let start = end;
  while (start > 0 && end - start < COMPANY_NAME_LIMIT && isCompanyNameChar(text[start - 1])) {
    start -= 1;
  }
  return text.slice(start, end).trim();
}

/** Up to 20 contiguous non-punctuation characters immediately after `start`. */
function companyNameAfter(text: string, start: number): string {
  let end = start;
  while (end < text.length && end - start < COMPANY_NAME_LIMIT && isCompanyNameChar(text[end])) {
    end += 1;
  }
  return text.slice(start, end).trim();
}

/** 「株式会社」 is normally a prefix, so its name follows; the other suffixes follow the name. */
function companyValue(text: string, suffix: string, start: number): string | null {
  const before = companyNameBefore(text, start);
  if (suffix === "株式会社") {
    const after = companyNameAfter(text, start + suffix.length);
    if (after) return (suffix + after).replace(/\s+/g, " ").trim();
    return before ? (before + suffix).replace(/\s+/g, " ").trim() : null;
  }
  if (!before) return null;
  const separator = /^[A-Za-z]/.test(suffix) ? " " : "";
  return (before + separator + suffix).replace(/\s+/g, " ").trim();
}

function collectCompanies(text: string, matches: LocatedMatch[]): void {
  COMPANY_PATTERN.lastIndex = 0;
  let found: RegExpExecArray | null;
  while ((found = COMPANY_PATTERN.exec(text)) !== null) {
    if (found[0].length === 0) {
      COMPANY_PATTERN.lastIndex += 1;
      continue;
    }
    const value = companyValue(text, found[0], found.index);
    if (value) matches.push({ index: found.index, kind: "company", value });
  }
}

/**
 * Find client/in-person information candidates in one block of visible text.
 * Matches are deduplicated by kind and value and returned in text order.
 */
export function findSensitiveInfo(text: string): SensitiveMatch[] {
  if (!text) return [];
  const matches: LocatedMatch[] = [];
  collectPattern(text, EMAIL_PATTERN, "email", matches);
  collectPattern(text, CHINA_MOBILE_PATTERN, "phone", matches);
  collectPattern(text, CHINA_LANDLINE_PATTERN, "phone", matches);
  collectPattern(text, JAPAN_PHONE_PATTERN, "phone", matches);
  collectCompanies(text, matches);
  matches.sort((left, right) => left.index - right.index);
  const seen = new Set<string>();
  const result: SensitiveMatch[] = [];
  for (const match of matches) {
    const key = match.kind + "\u0000" + match.value;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ kind: match.kind, value: match.value });
  }
  return result;
}

const JAPAN_PHONE_SHAPE = /^0\d{1,4}-\d{1,4}-\d{4}$/;
const CHINA_LANDLINE_SHAPE = /^0\d{2,3}-?\d{7,8}$/;

/**
 * Report-safe rendering: keeps enough shape to recognize the hit, never the
 * original value. E-mail keeps the first local character and the domain, a
 * mainland landline keeps its area code, other phones keep 3 leading and 4
 * trailing characters, and a company name keeps 1-2 characters on each end.
 */
export function maskSensitiveValue(kind: SensitiveKind, value: string): string {
  if (kind === "email") {
    const at = value.lastIndexOf("@");
    if (at <= 0) return "***";
    return value.slice(0, 1) + "***@" + value.slice(at + 1);
  }
  if (kind === "phone") {
    const compact = value.replace(/[\s()]/g, "");
    if (!JAPAN_PHONE_SHAPE.test(value) && CHINA_LANDLINE_SHAPE.test(compact)) {
      // With an explicit hyphen the area code is unambiguous; without one the
      // 2- or 3-digit split is inherently ambiguous, so keep the leading run.
      const area = /^(0\d{2,3})-/.exec(value)?.[1] ?? /^0\d{2,3}/.exec(compact)?.[0] ?? compact.slice(0, 3);
      return area + "-****";
    }
    const head = value.length <= 7 ? value.slice(0, 1) : value.slice(0, 3);
    const tail = value.length <= 4 ? "" : value.slice(-4);
    return head + "****" + tail;
  }
  const chars = Array.from(value);
  if (chars.length <= 2) return "***";
  const keep = chars.length >= 8 ? 2 : 1;
  return chars.slice(0, keep).join("") + "…" + chars.slice(-keep).join("");
}

/**
 * One sentence fragment for rule messages: "<n> 处客户信息：<masked examples>".
 * Duplicates are collapsed so the count matches the displayed examples.
 */
export function summarizeSensitiveMatches(matches: Iterable<SensitiveMatch>, limit = 3): string {
  const unique = new Map<string, SensitiveMatch>();
  for (const match of matches) unique.set(match.kind + "\u0000" + match.value, match);
  const values = Array.from(unique.values());
  if (values.length === 0) return "";
  const examples = values.slice(0, limit).map((match) => maskSensitiveValue(match.kind, match.value));
  return values.length + " 处客户信息：" + examples.join("、") + (values.length > limit ? " 等" : "");
}
