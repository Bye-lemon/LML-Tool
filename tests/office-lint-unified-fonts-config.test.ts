import { beforeEach, describe, expect, it, vi } from "vitest";
import { RULE_PRESETS_STORAGE_KEY, exportPresetsJson, saveCustomPreset } from "@/lib/office-lint/presets";
import {
  DEFAULT_UNIFIED_FONTS,
  loadUnifiedFonts,
  normalizeUnifiedFonts,
  saveUnifiedFonts,
} from "@/lib/office-lint/unified-fonts";

const DEFAULT_LATIN = "Arial";
const DEFAULT_CJK = "阿里巴巴普惠体";
const CUSTOM_LATIN = "Calibri";
const CUSTOM_CJK = "思源黑体";

const RESERVED_STORAGE_KEYS = new Set([RULE_PRESETS_STORAGE_KEY, "doc-lint-disabled-rules"]);

function storedKeyContaining(needle: string): string | null {
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key || RESERVED_STORAGE_KEYS.has(key)) continue;
    if ((localStorage.getItem(key) ?? "").includes(needle)) return key;
  }
  return null;
}

beforeEach(() => {
  localStorage.clear();
});

describe("AC-01 配置模型与默认值", () => {
  it("AC-01 默认值为西文 Arial、CJK 阿里巴巴普惠体，且默认配置规范化结果仍为默认值", () => {
    expect(DEFAULT_UNIFIED_FONTS).toEqual({ latin: DEFAULT_LATIN, cjk: DEFAULT_CJK });
    expect(normalizeUnifiedFonts(undefined)).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts(null)).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts({})).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts(DEFAULT_UNIFIED_FONTS)).toEqual(DEFAULT_UNIFIED_FONTS);
  });

  it("AC-01 规范化：缺失、空串、空白串与非字符串字段回退对应默认值，未知字段忽略", () => {
    expect(normalizeUnifiedFonts({ latin: "", cjk: "" })).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts({ latin: "   ", cjk: " \t " })).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts({ latin: 42, cjk: null })).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts("not-an-object")).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts(["x"])).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(normalizeUnifiedFonts(7)).toEqual(DEFAULT_UNIFIED_FONTS);

    expect(normalizeUnifiedFonts({ latin: CUSTOM_LATIN })).toEqual({
      latin: CUSTOM_LATIN,
      cjk: DEFAULT_CJK,
    });
    expect(normalizeUnifiedFonts({ cjk: CUSTOM_CJK })).toEqual({
      latin: DEFAULT_LATIN,
      cjk: CUSTOM_CJK,
    });
    expect(normalizeUnifiedFonts({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK, extra: "ignored" })).toEqual({
      latin: CUSTOM_LATIN,
      cjk: CUSTOM_CJK,
    });
  });

  it("AC-01 旧版 {chinese, japanese} 字段按未知字段忽略并回退到新默认值", () => {
    expect(normalizeUnifiedFonts({ chinese: CUSTOM_CJK, japanese: "Noto Sans JP" })).toEqual(DEFAULT_UNIFIED_FONTS);
    expect(
      normalizeUnifiedFonts({ latin: CUSTOM_LATIN, chinese: CUSTOM_CJK, japanese: "Meiryo", cjk: CUSTOM_CJK }),
    ).toEqual({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });
  });

  it("AC-01 非空自定义名称以 trim 后的结果规范化并持久化往返", () => {
    expect(normalizeUnifiedFonts({ latin: "  Calibri  ", cjk: "\t思源黑体\n" })).toEqual({
      latin: CUSTOM_LATIN,
      cjk: CUSTOM_CJK,
    });

    const saved = saveUnifiedFonts({ latin: "  Calibri  ", cjk: " 思源黑体 " });
    expect(saved).toEqual({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });
    expect(loadUnifiedFonts()).toEqual(saved);

    // 只有空白字符的名称不是有效自定义名称，回退对应默认值。
    expect(saveUnifiedFonts({ latin: "   " })).toEqual({ latin: DEFAULT_LATIN, cjk: CUSTOM_CJK });
  });

  it("AC-01 localStorage 写入抛错时 saveUnifiedFonts 不抛错（按实现约定静默忽略）", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    try {
      let result: ReturnType<typeof saveUnifiedFonts> | undefined;
      expect(() => {
        result = saveUnifiedFonts({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });
      }).not.toThrow();
      expect(result).toEqual({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });
      expect(loadUnifiedFonts()).toEqual(DEFAULT_UNIFIED_FONTS);
    } finally {
      setItem.mockRestore();
    }
  });

  it("AC-01 保存与读取往返，写入独立 localStorage 键且不触碰规则预设键", () => {
    expect(loadUnifiedFonts()).toEqual(DEFAULT_UNIFIED_FONTS);

    saveUnifiedFonts({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });
    expect(loadUnifiedFonts()).toEqual({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });

    const fontKey = storedKeyContaining(CUSTOM_LATIN);
    expect(fontKey).not.toBeNull();
    expect(fontKey).not.toBe(RULE_PRESETS_STORAGE_KEY);
    expect(localStorage.getItem(RULE_PRESETS_STORAGE_KEY)).toBeNull();

    // 部分更新保留另一字段的已有值；显式 undefined 不覆盖已保存值。
    saveUnifiedFonts({ cjk: "方正兰亭黑" });
    expect(loadUnifiedFonts()).toEqual({ latin: CUSTOM_LATIN, cjk: "方正兰亭黑" });
    saveUnifiedFonts({ latin: "Segoe UI" });
    expect(loadUnifiedFonts()).toEqual({ latin: "Segoe UI", cjk: "方正兰亭黑" });
    saveUnifiedFonts({ latin: undefined });
    expect(loadUnifiedFonts()).toEqual({ latin: "Segoe UI", cjk: "方正兰亭黑" });
    saveUnifiedFonts({ cjk: undefined });
    expect(loadUnifiedFonts()).toEqual({ latin: "Segoe UI", cjk: "方正兰亭黑" });
    expect(saveUnifiedFonts({})).toEqual({ latin: "Segoe UI", cjk: "方正兰亭黑" });
  });

  it("AC-01 非法或损坏的持久化内容在读取时回退默认值，旧字段内容回退新默认", () => {
    saveUnifiedFonts({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });
    const fontKey = storedKeyContaining(CUSTOM_LATIN);
    expect(fontKey).not.toBeNull();
    const key = fontKey as string;

    localStorage.setItem(key, "{not-json");
    expect(loadUnifiedFonts()).toEqual(DEFAULT_UNIFIED_FONTS);

    localStorage.setItem(key, JSON.stringify({ latin: "  ", cjk: "" }));
    expect(loadUnifiedFonts()).toEqual(DEFAULT_UNIFIED_FONTS);

    localStorage.setItem(key, JSON.stringify({ latin: CUSTOM_LATIN, cjk: 12, extra: true }));
    expect(loadUnifiedFonts()).toEqual({ latin: CUSTOM_LATIN, cjk: DEFAULT_CJK });

    localStorage.setItem(key, JSON.stringify({ chinese: CUSTOM_CJK, japanese: "Meiryo" }));
    expect(loadUnifiedFonts()).toEqual(DEFAULT_UNIFIED_FONTS);

    localStorage.setItem(key, JSON.stringify(["unexpected"]));
    expect(loadUnifiedFonts()).toEqual(DEFAULT_UNIFIED_FONTS);
  });

  it("AC-01 规则预设导出格式（version 1，仅 enabledRuleIds 等预设字段）不因统一字体配置改变", () => {
    saveCustomPreset("我的组合", ["xlsx-gridlines", "xlsx-metadata"]);
    const before = exportPresetsJson();

    saveUnifiedFonts({ latin: CUSTOM_LATIN, cjk: CUSTOM_CJK });
    const after = exportPresetsJson();

    expect(after).toBe(before);
    const parsed = JSON.parse(after) as {
      version: number;
      presets: Array<Record<string, unknown>>;
    };
    expect(parsed.version).toBe(1);
    expect(Object.keys(parsed).sort()).toEqual(["presets", "version"]);
    expect(parsed.presets).toHaveLength(1);
    expect(Object.keys(parsed.presets[0]).sort()).toEqual(["description", "enabledRuleIds", "name"]);
    expect(after).not.toContain(CUSTOM_LATIN);
    expect(after).not.toContain(CUSTOM_CJK);
  });
});
