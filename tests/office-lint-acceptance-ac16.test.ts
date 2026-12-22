import { beforeEach, describe, expect, it } from "vitest";
import * as presets from "@/lib/office-lint/presets";

type PresetImportResult = { imported: number; skipped: number };
type PresetApi = typeof presets & {
  exportPresetsJson?: () => string;
  importPresetsJson?: (text: string) => PresetImportResult;
};

const api = presets as PresetApi;

function required<T>(value: T | undefined, name: string): T {
  if (typeof value !== "function") throw new Error("预设模块缺少导出函数 " + name);
  return value;
}

function storageSnapshot(): string | null {
  return localStorage.getItem(presets.RULE_PRESETS_STORAGE_KEY);
}

beforeEach(() => {
  localStorage.clear();
});

describe("AC-16 预设导入导出纯函数", () => {
  it("AC-16 导出自定义预设为带版本号的 JSON，并排除内置预设与内部字段", () => {
    const first = presets.saveCustomPreset("对外交付精简", ["xlsx-gridlines", "xlsx-metadata"]);
    const second = presets.saveCustomPreset("周报", ["docx-metadata"]);
    const exportPresetsJson = required(api.exportPresetsJson, "exportPresetsJson");

    const parsed = JSON.parse(exportPresetsJson()) as {
      version: number;
      presets: Array<Record<string, unknown>>;
    };

    expect(parsed.version).toBe(1);
    expect(parsed.presets).toEqual([
      {
        name: first.name,
        description: first.description,
        enabledRuleIds: first.enabledRuleIds,
      },
      {
        name: second.name,
        description: second.description,
        enabledRuleIds: second.enabledRuleIds,
      },
    ]);
    for (const item of parsed.presets) {
      expect(Object.keys(item).sort()).toEqual(["description", "enabledRuleIds", "name"]);
    }
    const builtinNames = new Set(presets.builtinPresets().map((preset) => preset.name));
    for (const item of parsed.presets) expect(builtinNames.has(String(item.name))).toBe(false);
  });

  it("AC-16 没有自定义预设时导出空列表", () => {
    const exportPresetsJson = required(api.exportPresetsJson, "exportPresetsJson");
    const parsed = JSON.parse(exportPresetsJson()) as { version: number; presets: unknown[] };
    expect(parsed).toEqual({ version: 1, presets: [] });
  });

  it("AC-16 导入有效预设：丢弃未知规则 id、分配新 id、持久化并返回导入/跳过数量", () => {
    const existing = presets.saveCustomPreset("已存在", ["docx-metadata"]);
    const importedIdBefore = existing.id;
    const importPresetsJson = required(api.importPresetsJson, "importPresetsJson");
    const catalog = new Set(presets.catalogRuleIds());
    const known = ["xlsx-gridlines", "xlsx-metadata"].filter((id) => catalog.has(id));
    expect(known).toHaveLength(2);

    const result = importPresetsJson(
      JSON.stringify({
        version: 1,
        presets: [
          {
            name: " 导入组合 ",
            description: "来自文件",
            enabledRuleIds: [...known, "unknown-rule-id"],
          },
        ],
      }),
    );

    expect(result).toEqual({ imported: 1, skipped: 0 });
    const loaded = presets.loadCustomPresets();
    expect(loaded).toHaveLength(2);
    const imported = loaded.find((preset) => preset.name === "导入组合");
    expect(imported, "导入预设应写入本地存储").toBeDefined();
    expect(imported!.id).not.toBe(importedIdBefore);
    expect(imported!.id.startsWith("custom-")).toBe(true);
    expect(imported!.builtin).toBe(false);
    expect(imported!.description).toBe("来自文件");
    expect(imported!.enabledRuleIds).toEqual(known);
    expect(storageSnapshot()).toContain("导入组合");
  });

  it("AC-16 导入时忽略大小写跳过与内置或已有自定义预设重名的条目", () => {
    presets.saveCustomPreset("Weekly", ["xlsx-gridlines"]);
    const importPresetsJson = required(api.importPresetsJson, "importPresetsJson");
    const builtinName = presets.builtinPresets()[0].name;
    const result = importPresetsJson(
      JSON.stringify({
        version: 1,
        presets: [
          { name: "weekly", description: "", enabledRuleIds: [] },
          { name: builtinName.toLowerCase(), description: "", enabledRuleIds: [] },
          { name: "全新组合", description: "", enabledRuleIds: ["xlsx-metadata"] },
        ],
      }),
    );

    expect(result).toEqual({ imported: 1, skipped: 2 });
    const loaded = presets.loadCustomPresets();
    expect(loaded.map((preset) => preset.name)).toEqual(["Weekly", "全新组合"]);
  });

  it("AC-16 导入时超过 20 个自定义预设上限的部分跳过", () => {
    for (let index = 0; index < 18; index += 1) {
      presets.saveCustomPreset("已有 " + index, ["xlsx-gridlines"]);
    }
    const importPresetsJson = required(api.importPresetsJson, "importPresetsJson");
    const result = importPresetsJson(
      JSON.stringify({
        version: 1,
        presets: ["新一", "新二", "新三", "新四", "新五"].map((name) => ({
          name,
          description: "",
          enabledRuleIds: ["xlsx-metadata"],
        })),
      }),
    );

    expect(result).toEqual({ imported: 2, skipped: 3 });
    const loaded = presets.loadCustomPresets();
    expect(loaded).toHaveLength(presets.MAX_CUSTOM_PRESETS);
    const names = loaded.map((preset) => preset.name);
    expect(names).toContain("新一");
    expect(names).toContain("新二");
    expect(names).not.toContain("新三");
    expect(names).not.toContain("新五");

    const fullImport = importPresetsJson(
      JSON.stringify({
        version: 1,
        presets: [{ name: "再多一个", description: "", enabledRuleIds: [] }],
      }),
    );
    expect(fullImport).toEqual({ imported: 0, skipped: 1 });
    expect(presets.loadCustomPresets()).toHaveLength(presets.MAX_CUSTOM_PRESETS);
  });

  it("AC-16 非法 JSON 或校验失败时报错且不修改现有预设", () => {
    presets.saveCustomPreset("保留组合", ["xlsx-gridlines"]);
    const snapshot = storageSnapshot();
    const importPresetsJson = required(api.importPresetsJson, "importPresetsJson");
    const longName = "长".repeat(presets.MAX_PRESET_NAME_LENGTH + 1);
    const invalidPayloads = [
      "{not json",
      JSON.stringify({ version: 2, presets: [] }),
      JSON.stringify({ version: 1 }),
      JSON.stringify({ version: 1, presets: "nope" }),
      JSON.stringify({ version: 1, presets: [null] }),
      JSON.stringify({ version: 1, presets: [{ name: "", enabledRuleIds: [] }] }),
      JSON.stringify({ version: 1, presets: [{ name: "   ", enabledRuleIds: [] }] }),
      JSON.stringify({ version: 1, presets: [{ name: longName, enabledRuleIds: [] }] }),
      JSON.stringify({ version: 1, presets: [{ name: "坏规则", enabledRuleIds: "xlsx-gridlines" }] }),
      JSON.stringify({ version: 1, presets: [{ name: "坏规则", enabledRuleIds: [1, 2] }] }),
      JSON.stringify({
        version: 1,
        presets: [
          { name: "合法但同批有坏条目", enabledRuleIds: [] },
          { name: longName, enabledRuleIds: [] },
        ],
      }),
    ];

    for (const payload of invalidPayloads) {
      expect(() => importPresetsJson(payload), payload).toThrow();
      expect(storageSnapshot()).toBe(snapshot);
      expect(presets.loadCustomPresets().map((preset) => preset.name)).toEqual(["保留组合"]);
    }
  });

  it("AC-16 导出后导入可往返恢复自定义预设", () => {
    presets.saveCustomPreset("往返组合", ["xlsx-gridlines", "xlsx-metadata"]);
    const exportPresetsJson = required(api.exportPresetsJson, "exportPresetsJson");
    const importPresetsJson = required(api.importPresetsJson, "importPresetsJson");
    const exported = exportPresetsJson();
    const originalNames = presets.loadCustomPresets().map((preset) => preset.name);

    for (const preset of presets.loadCustomPresets()) presets.deleteCustomPreset(preset.id);
    expect(presets.loadCustomPresets()).toEqual([]);

    const result = importPresetsJson(exported);
    expect(result).toEqual({ imported: originalNames.length, skipped: 0 });
    expect(presets.loadCustomPresets().map((preset) => preset.name)).toEqual(originalNames);
  });
});
