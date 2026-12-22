import { RULE_CATALOG } from "./engine";
import type { RuleCategory } from "./types";

export interface RulePreset {
  id: string;
  name: string;
  description: string;
  enabledRuleIds: string[];
  builtin?: boolean;
}

export const RULE_PRESETS_STORAGE_KEY = "doc-lint-rule-presets";
export const MAX_CUSTOM_PRESETS = 20;
export const MAX_PRESET_NAME_LENGTH = 30;

export const BUILTIN_PRESET_IDS = ["default", "delivery", "format-only", "suggestion", "strict"] as const;
export type BuiltinPresetId = (typeof BUILTIN_PRESET_IDS)[number];

const BUILTIN_ID_SET: ReadonlySet<string> = new Set(BUILTIN_PRESET_IDS);

const CUSTOM_PRESET_DESCRIPTION = "自定义规则组合。";

/** All rule ids in catalog order. */
export function catalogRuleIds(): string[] {
  return RULE_CATALOG.map((rule) => rule.id);
}

function catalogIdsWhere(predicate: (rule: (typeof RULE_CATALOG)[number]) => boolean): string[] {
  return RULE_CATALOG.filter(predicate).map((rule) => rule.id);
}

function idsInCategories(categories: readonly RuleCategory[]): string[] {
  const allowed = new Set<RuleCategory>(categories);
  return catalogIdsWhere((rule) => allowed.has(rule.category));
}

/** Built-in presets, derived from RULE_CATALOG on every call so catalog changes stay in sync. */
export function builtinPresets(): RulePreset[] {
  const all = catalogRuleIds();
  return [
    {
      id: "default",
      name: "默认",
      description: "开启各规则默认启用的检查项。",
      enabledRuleIds: catalogIdsWhere((rule) => rule.defaultOn),
      builtin: true,
    },
    {
      id: "delivery",
      name: "对外交付",
      description: "开启全部规则，覆盖敏感信息、机密标记、页码等对外交付检查项。",
      enabledRuleIds: [...all],
      builtin: true,
    },
    {
      id: "format-only",
      name: "仅格式",
      description: "只检查版式与结构类规则。",
      enabledRuleIds: idsInCategories(["format"]),
      builtin: true,
    },
    {
      id: "suggestion",
      name: "格式与内容",
      description: "检查格式与内容类规则，不启用建议类规则。",
      enabledRuleIds: idsInCategories(["format", "content"]),
      builtin: true,
    },
    {
      id: "strict",
      name: "严格",
      description: "开启全部规则，不省略任何检查项。",
      enabledRuleIds: [...all],
      builtin: true,
    },
  ];
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function normalizeRuleIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function readStoredPresets(): unknown[] {
  try {
    const raw = localStorage.getItem(RULE_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface ParsedPreset {
  id: string;
  name: string;
  description: string;
  enabledRuleIds: string[];
}

function parseStoredPreset(value: unknown): ParsedPreset | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== "string" || candidate.id.length === 0) return null;
  if (typeof candidate.name !== "string") return null;
  if (!Array.isArray(candidate.enabledRuleIds)) return null;
  if (!candidate.enabledRuleIds.every((id) => typeof id === "string")) return null;
  return {
    id: candidate.id,
    name: candidate.name,
    description: typeof candidate.description === "string" ? candidate.description : "",
    enabledRuleIds: normalizeRuleIds(candidate.enabledRuleIds as string[]),
  };
}

function writeCustomPresets(presets: readonly RulePreset[]): void {
  localStorage.setItem(RULE_PRESETS_STORAGE_KEY, JSON.stringify(presets));
}

/** Custom presets stored in localStorage; corrupted or invalid entries are ignored. */
export function loadCustomPresets(): RulePreset[] {
  const presets: RulePreset[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const entry of readStoredPresets()) {
    const parsed = parseStoredPreset(entry);
    if (!parsed || BUILTIN_ID_SET.has(parsed.id) || seenIds.has(parsed.id)) continue;
    const name = parsed.name.trim();
    const nameLength = Array.from(name).length;
    if (nameLength === 0 || nameLength > MAX_PRESET_NAME_LENGTH) continue;
    const normalizedName = normalizeName(name);
    if (seenNames.has(normalizedName)) continue;
    seenIds.add(parsed.id);
    seenNames.add(normalizedName);
    presets.push({ ...parsed, name, builtin: false });
    if (presets.length >= MAX_CUSTOM_PRESETS) break;
  }
  return presets;
}

let customPresetSequence = 0;

function createCustomPresetId(existing: readonly RulePreset[]): string {
  const used = new Set(existing.map((preset) => preset.id));
  let id: string;
  do {
    customPresetSequence += 1;
    id = "custom-" + Date.now().toString(36) + "-" + customPresetSequence.toString(36);
  } while (used.has(id));
  return id;
}

/**
 * Saves a custom preset. Names are trimmed, compared case-insensitively and capped at
 * MAX_PRESET_NAME_LENGTH characters; duplicate names and the custom preset limit throw.
 */
export function saveCustomPreset(name: string, enabledRuleIds: readonly string[]): RulePreset {
  const trimmed = name.trim();
  const nameLength = Array.from(trimmed).length;
  if (nameLength === 0) throw new Error("预设名称不能为空。");
  if (nameLength > MAX_PRESET_NAME_LENGTH) {
    throw new Error("预设名称最多 " + MAX_PRESET_NAME_LENGTH + " 个字。");
  }
  const custom = loadCustomPresets();
  const normalizedName = normalizeName(trimmed);
  if (custom.some((preset) => normalizeName(preset.name) === normalizedName)) {
    throw new Error("已存在同名预设「" + trimmed + "」。");
  }
  if (custom.length >= MAX_CUSTOM_PRESETS) {
    throw new Error("最多保存 " + MAX_CUSTOM_PRESETS + " 个自定义预设。");
  }
  const preset: RulePreset = {
    id: createCustomPresetId(custom),
    name: trimmed,
    description: CUSTOM_PRESET_DESCRIPTION,
    enabledRuleIds: normalizeRuleIds(enabledRuleIds),
    builtin: false,
  };
  try {
    writeCustomPresets([...custom, preset]);
  } catch (error) {
    throw new Error("无法写入本地存储，自定义预设未保存。", { cause: error });
  }
  return preset;
}

/** Deletes a custom preset by id. Built-in presets and unknown ids return false. */
export function deleteCustomPreset(id: string): boolean {
  if (BUILTIN_ID_SET.has(id)) return false;
  const custom = loadCustomPresets();
  const next = custom.filter((preset) => preset.id !== id);
  if (next.length === custom.length) return false;
  writeCustomPresets(next);
  return true;
}

interface PresetExportEntry {
  name: string;
  description: string;
  enabledRuleIds: string[];
}

/** Versioned JSON representation of custom presets shown in exports. */
export function exportPresetsJson(): string {
  const presets: PresetExportEntry[] = loadCustomPresets().map((preset) => ({
    name: preset.name,
    description: preset.description,
    enabledRuleIds: [...preset.enabledRuleIds],
  }));
  return JSON.stringify({ version: 1, presets }, null, 2);
}

interface ValidatedImportEntry {
  name: string;
  description: string;
  enabledRuleIds: string[];
}

function parseImportEntry(value: unknown): ValidatedImportEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("预设文件中的条目格式无效。");
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.name !== "string") throw new Error("预设名称必须是字符串。");
  const name = candidate.name.trim();
  const nameLength = Array.from(name).length;
  if (nameLength === 0) throw new Error("预设名称不能为空。");
  if (nameLength > MAX_PRESET_NAME_LENGTH) {
    throw new Error("预设名称最多 " + MAX_PRESET_NAME_LENGTH + " 个字。");
  }
  if (!Array.isArray(candidate.enabledRuleIds) || !candidate.enabledRuleIds.every((id) => typeof id === "string")) {
    throw new Error("预设的规则列表必须是字符串数组。");
  }
  return {
    name,
    description: typeof candidate.description === "string" ? candidate.description : "",
    enabledRuleIds: candidate.enabledRuleIds as string[],
  };
}

/**
 * Imports presets from versioned JSON. The whole batch is validated before anything is written.
 * Unknown rule ids are dropped, duplicate names and entries beyond the custom preset limit are
 * skipped (and counted), and accepted presets receive fresh ids.
 */
export function importPresetsJson(text: string): { imported: number; skipped: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error("预设文件不是有效的 JSON。");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("预设文件格式无效。");
  }
  const payload = parsed as Record<string, unknown>;
  if (payload.version !== 1) throw new Error("预设文件版本不受支持。");
  if (!Array.isArray(payload.presets)) throw new Error("预设列表格式无效。");
  const entries = payload.presets.map(parseImportEntry);

  const catalog = new Set(catalogRuleIds());
  const existing = loadCustomPresets();
  const names = new Set<string>();
  for (const preset of builtinPresets()) names.add(normalizeName(preset.name));
  for (const preset of existing) names.add(normalizeName(preset.name));

  const accepted: RulePreset[] = [];
  let skipped = 0;
  for (const entry of entries) {
    const normalized = normalizeName(entry.name);
    if (names.has(normalized) || existing.length + accepted.length >= MAX_CUSTOM_PRESETS) {
      skipped += 1;
      continue;
    }
    const enabledRuleIds = normalizeRuleIds(entry.enabledRuleIds).filter((id) => catalog.has(id));
    const preset: RulePreset = {
      id: createCustomPresetId([...existing, ...accepted]),
      name: entry.name,
      description: entry.description,
      enabledRuleIds,
      builtin: false,
    };
    names.add(normalized);
    accepted.push(preset);
  }
  if (accepted.length > 0) {
    try {
      writeCustomPresets([...existing, ...accepted]);
    } catch (error) {
      throw new Error("无法写入本地存储，导入的预设未保存。", { cause: error });
    }
  }
  return { imported: accepted.length, skipped };
}

/** Rule ids from allRuleIds that the preset does not enable. */
export function presetDisabledIds(preset: RulePreset, allRuleIds: readonly string[]): Set<string> {
  const enabled = new Set(preset.enabledRuleIds);
  return new Set(allRuleIds.filter((id) => !enabled.has(id)));
}

/** Number of rules the preset enables among allRuleIds. */
export function presetSelectedCount(preset: RulePreset, allRuleIds: readonly string[]): number {
  const enabled = new Set(preset.enabledRuleIds);
  let count = 0;
  for (const id of new Set(allRuleIds)) {
    if (enabled.has(id)) count += 1;
  }
  return count;
}

/** Rule ids shared by the preset and allRuleIds, in allRuleIds order. */
export function ruleIdsForPreset(preset: RulePreset, allRuleIds: readonly string[]): string[] {
  const enabled = new Set(preset.enabledRuleIds);
  return [...new Set(allRuleIds)].filter((id) => enabled.has(id));
}
