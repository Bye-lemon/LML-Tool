import { describe, expect, it } from "vitest";
import { readChoices, choiceMarkdown } from "./catalog";
import { libraries, samples } from "./catalog-data";
describe("component selection catalog", () => {
  it("restores known unique choices and rejects stale identifiers", () => {
    expect(
      readChoices({ getItem: () => JSON.stringify(["reui-tree", "unknown", "reui-tree", 42, "coss-number"]) }),
    ).toEqual(["reui-tree", "coss-number"]);
  });
  it("keeps the page usable when storage fails or contains malformed data", () => {
    expect(readChoices({ getItem: () => "{broken" })).toEqual([]);
    expect(
      readChoices({
        getItem: () => {
          throw new Error("storage unavailable");
        },
      }),
    ).toEqual([]);
    expect(readChoices({ getItem: () => '{"id":"reui-tree"}' })).toEqual([]);
  });
  it("exports exact selected components, notes and evidence limits", () => {
    const result = choiceMarkdown(["reui-tree", "intent-number"], { "reui-tree": "保留方向键与多选" });
    expect(result).toContain("保留方向键与多选");
    expect(result).toContain("本地样本：有");
    expect(result).toContain("本地样本：无，仅官方参考");
    expect(result).toContain("不代表已完成生产接入或验收");
    expect(result).not.toContain("Spotlight");
  });
  it("contains all twelve sources and unique well-linked candidates", () => {
    expect(libraries).toHaveLength(12);
    expect(samples).toHaveLength(41);
    expect(new Set(samples.map((sample) => sample.id)).size).toBe(samples.length);
    for (const sample of samples) {
      expect(libraries.some((lib) => lib.id === sample.library)).toBe(true);
      expect(sample.url).toMatch(/^https:\/\/|^\.\/detail\.html#/);
    }
  });
});
