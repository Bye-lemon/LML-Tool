import { beforeEach, describe, expect, it } from "vitest";
import { RULE_CATALOG } from "@/lib/office-lint/engine";
import {
  BUILTIN_PRESET_IDS,
  MAX_CUSTOM_PRESETS,
  MAX_PRESET_NAME_LENGTH,
  RULE_PRESETS_STORAGE_KEY,
  builtinPresets,
  catalogRuleIds,
  deleteCustomPreset,
  loadCustomPresets,
  presetDisabledIds,
  presetSelectedCount,
  ruleIdsForPreset,
  saveCustomPreset,
} from "@/lib/office-lint/presets";

function builtin(id: string) {
  const preset = builtinPresets().find((candidate) => candidate.id === id);
  expect(preset, id).toBeDefined();
  return preset!;
}

beforeEach(() => {
  localStorage.clear();
});

describe("built-in rule presets", () => {
  it("exposes the five catalog-derived presets", () => {
    const presets = builtinPresets();
    expect(presets.map((preset) => preset.id)).toEqual([...BUILTIN_PRESET_IDS]);
    expect(presets).toHaveLength(5);
    const catalog = new Set(catalogRuleIds());
    for (const preset of presets) {
      expect(preset.builtin).toBe(true);
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(new Set(preset.enabledRuleIds).size).toBe(preset.enabledRuleIds.length);
      expect(preset.enabledRuleIds.length).toBeGreaterThan(0);
      for (const id of preset.enabledRuleIds) expect(catalog.has(id)).toBe(true);
    }
    expect(new Set(presets.map((preset) => preset.name)).size).toBe(presets.length);
  });

  it("keeps the default preset aligned with each rule's defaultOn flag", () => {
    const expected = RULE_CATALOG.filter((rule) => rule.defaultOn).map((rule) => rule.id);
    expect(builtin("default").enabledRuleIds).toEqual(expected);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(RULE_CATALOG.length);
  });

  it("enables every rule for delivery and strict, including sensitive and page-number checks", () => {
    const all = catalogRuleIds();
    expect(builtin("delivery").enabledRuleIds).toEqual(all);
    expect(builtin("strict").enabledRuleIds).toEqual(all);
    expect(builtin("delivery").enabledRuleIds).toEqual(
      expect.arrayContaining([
        "xlsx-sensitive-info",
        "xlsx-confidential-mark",
        "xlsx-footer-page-number",
        "docx-confidential-mark",
        "pptx-confidential-mark",
      ]),
    );
  });

  it("derives format-only and suggestion presets from rule categories", () => {
    const formatIds = RULE_CATALOG.filter((rule) => rule.category === "format").map((rule) => rule.id);
    expect(builtin("format-only").enabledRuleIds).toEqual(formatIds);

    const formatAndContent = RULE_CATALOG.filter((rule) => rule.category !== "suggestion").map((rule) => rule.id);
    expect(builtin("suggestion").enabledRuleIds).toEqual(formatAndContent);
    expect(builtin("suggestion").enabledRuleIds.length).toBeGreaterThan(builtin("format-only").enabledRuleIds.length);
  });

  it("returns a fresh copy on every call", () => {
    const first = builtinPresets();
    first[0].enabledRuleIds.push("tampered-rule");
    first[1].name = "tampered";
    expect(builtinPresets()[0].enabledRuleIds).not.toContain("tampered-rule");
    expect(builtinPresets()[1].name).toBe("对外交付");
  });
});

describe("custom rule preset storage", () => {
  it("saves, reloads and deletes a custom preset", () => {
    const saved = saveCustomPreset("我的组合", ["xlsx-gridlines", "xlsx-metadata", "xlsx-gridlines"]);
    expect(saved.builtin).toBe(false);
    expect(saved.id.startsWith("custom-")).toBe(true);
    expect(saved.enabledRuleIds).toEqual(["xlsx-gridlines", "xlsx-metadata"]);

    expect(JSON.parse(localStorage.getItem(RULE_PRESETS_STORAGE_KEY)!)).toEqual([saved]);
    expect(loadCustomPresets()).toEqual([saved]);

    expect(deleteCustomPreset(saved.id)).toBe(true);
    expect(loadCustomPresets()).toEqual([]);
    expect(deleteCustomPreset(saved.id)).toBe(false);
    expect(loadCustomPresets()).toEqual([]);
  });

  it("keeps custom presets in insertion order across saves", () => {
    const first = saveCustomPreset("组合一", ["xlsx-gridlines"]);
    const second = saveCustomPreset("组合二", ["xlsx-metadata"]);
    expect(loadCustomPresets()).toEqual([first, second]);
    expect(deleteCustomPreset(first.id)).toBe(true);
    expect(loadCustomPresets()).toEqual([second]);
    expect(deleteCustomPreset("default")).toBe(false);
  });

  it("returns no custom presets when storage is empty or corrupted", () => {
    expect(loadCustomPresets()).toEqual([]);
    localStorage.setItem(RULE_PRESETS_STORAGE_KEY, "not-json");
    expect(loadCustomPresets()).toEqual([]);
    localStorage.setItem(RULE_PRESETS_STORAGE_KEY, "{}");
    expect(loadCustomPresets()).toEqual([]);
    localStorage.setItem(RULE_PRESETS_STORAGE_KEY, "null");
    expect(loadCustomPresets()).toEqual([]);
    expect(saveCustomPreset("覆盖损坏数据", []).name).toBe("覆盖损坏数据");
    expect(loadCustomPresets()).toHaveLength(1);
  });

  it("drops invalid entries instead of failing the whole list", () => {
    localStorage.setItem(
      RULE_PRESETS_STORAGE_KEY,
      JSON.stringify([
        null,
        42,
        "text",
        [],
        { id: "custom-missing-name" },
        { id: "custom-bad-ids", name: "坏规则", description: "", enabledRuleIds: "nope" },
        { id: "custom-mixed-ids", name: "混合规则", description: "", enabledRuleIds: [1, 2] },
        { id: "default", name: "默认", description: "", enabledRuleIds: [] },
        { id: "custom-ok", name: " 可用 ", description: "", enabledRuleIds: ["xlsx-gridlines", "xlsx-gridlines"] },
      ]),
    );
    expect(loadCustomPresets()).toEqual([
      {
        id: "custom-ok",
        name: "可用",
        description: "",
        enabledRuleIds: ["xlsx-gridlines"],
        builtin: false,
      },
    ]);
  });

  it("deduplicates stored ids and names and caps the list", () => {
    localStorage.setItem(
      RULE_PRESETS_STORAGE_KEY,
      JSON.stringify([
        { id: "custom-a", name: "同名", enabledRuleIds: [] },
        { id: "custom-a", name: "另一条", enabledRuleIds: [] },
        { id: "custom-b", name: " 同名 ", enabledRuleIds: [] },
        ...Array.from({ length: MAX_CUSTOM_PRESETS + 5 }, (_, index) => ({
          id: "custom-extra-" + index,
          name: "额外 " + index,
          enabledRuleIds: [],
        })),
      ]),
    );
    const loaded = loadCustomPresets();
    expect(loaded).toHaveLength(MAX_CUSTOM_PRESETS);
    expect(loaded[0].id).toBe("custom-a");
    expect(loaded[0].name).toBe("同名");
  });

  it("validates and trims names, rejecting duplicates case-insensitively", () => {
    expect(() => saveCustomPreset("", [])).toThrow();
    expect(() => saveCustomPreset("   ", [])).toThrow();
    expect(() => saveCustomPreset("a".repeat(MAX_PRESET_NAME_LENGTH + 1), [])).toThrow();

    const longest = saveCustomPreset("a".repeat(MAX_PRESET_NAME_LENGTH), []);
    expect(longest.name).toHaveLength(MAX_PRESET_NAME_LENGTH);

    saveCustomPreset("周报", []);
    expect(() => saveCustomPreset("  周报  ", [])).toThrow();
    saveCustomPreset("Weekly", []);
    expect(() => saveCustomPreset("weekly", [])).toThrow();
    expect(loadCustomPresets()).toHaveLength(3);
  });

  it("enforces the custom preset limit and allows saving again after a delete", () => {
    for (let index = 0; index < MAX_CUSTOM_PRESETS; index += 1) {
      saveCustomPreset("预设 " + index, ["xlsx-gridlines"]);
    }
    expect(loadCustomPresets()).toHaveLength(MAX_CUSTOM_PRESETS);
    expect(() => saveCustomPreset("超出上限", [])).toThrow();

    const [first] = loadCustomPresets();
    expect(deleteCustomPreset(first.id)).toBe(true);
    const replacement = saveCustomPreset("替换", []);
    expect(replacement.id).not.toBe(first.id);
    expect(loadCustomPresets()).toHaveLength(MAX_CUSTOM_PRESETS);
  });
});

describe("preset selection helpers", () => {
  const preset = {
    id: "custom-x",
    name: "组合",
    description: "",
    enabledRuleIds: ["a", "c", "unknown-rule"],
  };
  const allRuleIds = ["a", "b", "c", "d"];

  it("computes disabled ids, selected count and ordered rule ids", () => {
    expect([...presetDisabledIds(preset, allRuleIds)].sort()).toEqual(["b", "d"]);
    expect(presetSelectedCount(preset, allRuleIds)).toBe(2);
    expect(ruleIdsForPreset(preset, allRuleIds)).toEqual(["a", "c"]);
    expect(presetDisabledIds(preset, allRuleIds).size + presetSelectedCount(preset, allRuleIds)).toBe(
      allRuleIds.length,
    );
  });

  it("ignores ids outside the supplied catalog", () => {
    expect(presetSelectedCount(preset, ["x", "y"])).toBe(0);
    expect(ruleIdsForPreset(preset, ["x", "y"])).toEqual([]);
    expect(presetDisabledIds(preset, ["x", "y"])).toEqual(new Set(["x", "y"]));
    expect(presetSelectedCount(preset, [])).toBe(0);
  });

  it("selects every rule for the delivery preset and none as disabled", () => {
    const all = catalogRuleIds();
    expect(presetSelectedCount(builtin("delivery"), all)).toBe(all.length);
    expect(presetDisabledIds(builtin("delivery"), all).size).toBe(0);
    expect(ruleIdsForPreset(builtin("delivery"), all)).toEqual(all);
  });
});
