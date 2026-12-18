import type { VoiceCorrectionSuggestion, VoiceReplacement, VoiceSettings } from "@/lib/voice-input";

export const MAX_REPLACEMENTS = 256;
export const MAX_VOCABULARY = 256;

/** 候选规则在所选范围下的状态：可新增、同范围已有、或已被全部应用的规则覆盖。 */
export type LearnedRuleStatus = "available" | "duplicate" | "covered";

const scopeKey = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
const fromKey = (value: string) => value.trim().toLowerCase();

export interface LearnedRuleCheck {
  status: LearnedRuleStatus;
  existing?: VoiceReplacement;
}

export function checkLearnedRule(
  existing: VoiceReplacement[],
  suggestion: Pick<VoiceCorrectionSuggestion, "from">,
  executable: string | null,
): LearnedRuleCheck {
  const from = fromKey(suggestion.from);
  const target = scopeKey(executable);
  const sameFrom = existing.filter((rule) => fromKey(rule.from) === from);
  const sameScope = sameFrom.find((rule) => scopeKey(rule.executable) === target);
  if (sameScope) return { status: "duplicate", existing: sameScope };
  if (target) {
    const global = sameFrom.find((rule) => scopeKey(rule.executable) === "");
    if (global) return { status: "covered", existing: global };
  }
  return { status: "available" };
}

/** 建议加入词典且尚未存在的短术语，保持候选顺序并去重。 */
export function vocabularyCandidates(settings: VoiceSettings, suggestions: VoiceCorrectionSuggestion[]): string[] {
  const seen = new Set(settings.vocabulary.map((word) => word.toLocaleLowerCase()));
  const result: string[] = [];
  for (const suggestion of suggestions) {
    const term = suggestion.vocabulary?.trim();
    if (!term || term.length > 80 || term.includes("\0") || seen.has(term.toLocaleLowerCase())) continue;
    seen.add(term.toLocaleLowerCase());
    result.push(term);
  }
  return result;
}

export interface LearnedPayload {
  suggestions: VoiceCorrectionSuggestion[];
  executable: string | null;
  vocabulary: string[];
}

export interface LearnedResult {
  next: VoiceSettings;
  addedRules: number;
  addedVocabulary: number;
}

/** 把用户在审阅框中确认的候选合并进设置；不读写 localStorage，也不自行保存。 */
export function applyLearnedCorrections(settings: VoiceSettings, payload: LearnedPayload): LearnedResult {
  const existing = settings.replacements ?? [];
  const replacements = [...existing];
  for (const suggestion of payload.suggestions) {
    if (replacements.length >= MAX_REPLACEMENTS) break;
    if (checkLearnedRule(replacements, suggestion, payload.executable).status !== "available") continue;
    replacements.push({
      from: suggestion.from,
      to: suggestion.to,
      executable: payload.executable?.trim() || null,
      word_boundary: suggestion.word_boundary,
    });
  }
  const vocabulary = [...settings.vocabulary];
  const words = new Set(vocabulary.map((word) => word.toLocaleLowerCase()));
  for (const raw of payload.vocabulary) {
    if (vocabulary.length >= MAX_VOCABULARY) break;
    const term = raw.trim();
    if (!term || term.length > 80 || term.includes("\0") || words.has(term.toLocaleLowerCase())) continue;
    words.add(term.toLocaleLowerCase());
    vocabulary.push(term);
  }
  return {
    next: { ...settings, replacements, vocabulary },
    addedRules: replacements.length - existing.length,
    addedVocabulary: vocabulary.length - settings.vocabulary.length,
  };
}
