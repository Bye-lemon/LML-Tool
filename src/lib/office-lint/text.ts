/** Text normalization and language heuristics shared by Excel and PowerPoint rules. */

const FULLWIDTH_ALNUM = /[Ａ-Ｚａ-ｚ０-９]/g;

export function toHalfwidthAlnum(value: string): string {
  return value.replace(FULLWIDTH_ALNUM, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
}

export function hasFullwidthAlnum(value: string): boolean {
  return /[Ａ-Ｚａ-ｚ０-９]/.test(value);
}

const CJK = "[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]";
const LATIN_OR_DIGIT = "[A-Za-z0-9]";
const CJK_LATIN_GAP = new RegExp("(?:" + CJK + LATIN_OR_DIGIT + ")|(?:" + LATIN_OR_DIGIT + CJK + ")");
const CJK_LATIN_GAP_GLOBAL = new RegExp("(?:" + CJK + LATIN_OR_DIGIT + ")|(?:" + LATIN_OR_DIGIT + CJK + ")", "g");

export function hasCjkLatinGap(value: string): boolean {
  return CJK_LATIN_GAP.test(value);
}

/** Insert a half-width space between CJK and Latin/digit characters. */
export function addCjkLatinSpacing(value: string): string {
  return value.replace(CJK_LATIN_GAP_GLOBAL, (pair) => pair[0] + " " + pair[1]);
}

export function containsKana(value: string): boolean {
  return /[\u3040-\u30ff]/.test(value);
}

export function containsCjk(value: string): boolean {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(value);
}

export type TextLanguage = "ja" | "zh" | "neutral";

export function detectLanguage(value: string): TextLanguage {
  if (containsKana(value)) return "ja";
  if (/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(value)) return "zh";
  return "neutral";
}

export const CHINESE_FONT = "阿里巴巴普惠体";
export const JAPANESE_FONT = "Meiryo";

const CHINESE_FONT_PATTERN = /阿里巴巴普惠体|Alibaba\s*PuHuiTi/i;
const JAPANESE_FONT_PATTERN = /^Meiryo(?:\s*UI)?$/i;

export function isCompliantFont(typeface: string, language: TextLanguage): boolean {
  if (language === "ja") return JAPANESE_FONT_PATTERN.test(typeface.trim());
  if (language === "zh") return CHINESE_FONT_PATTERN.test(typeface.trim());
  return true;
}

export function expectedFont(language: TextLanguage): string {
  return language === "ja" ? JAPANESE_FONT : CHINESE_FONT;
}

/** Symbol and icon fonts are intentional; the body-font rule never rewrites them. */
export function isSymbolFont(name: string): boolean {
  return /^(?:Wingdings|Webdings|Symbol|Marlett|MT Extra|@)/i.test(name.trim());
}
