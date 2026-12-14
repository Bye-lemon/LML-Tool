import { describe, expect, it } from "vitest";
import { matchingSourcePreset, sourcePresets } from "@/lib/development-source-presets";

describe("curated development source presets", () => {
  it("covers every configurable tool with official and mirror options and separate safe probe URLs", () => {
    for (const source of ["npm", "bun", "nvm", "corepack", "pip", "uv", "rustup", "cargo", "go"]) {
      const presets = sourcePresets(source);
      expect(presets.length).toBeGreaterThanOrEqual(2);
      expect(presets.filter((preset) => preset.kind === "official")).toHaveLength(1);
      expect(new Set(presets.map((preset) => preset.id)).size).toBe(presets.length);
      for (const preset of presets) {
        for (const endpoint of [preset.testUrl, preset.value.replace(/^sparse\+/, "").split(",")[0]]) {
          const url = new URL(endpoint);
          expect(url.protocol).toBe("https:");
          expect(url.username + url.password + url.search + url.hash).toBe("");
        }
        expect(new URL(preset.documentationUrl).protocol).toBe("https:");
      }
    }
    expect(sourcePresets("unsupported-tool")).toEqual([]);
  });

  it("keeps Rust distribution and Cargo sparse index separate even for the same provider", () => {
    const rustup = sourcePresets("rustup").find((preset) => preset.id === "rsproxy")!;
    const cargo = sourcePresets("cargo").find((preset) => preset.id === "rsproxy")!;
    expect(rustup.value).toBe("https://rsproxy.cn");
    expect(cargo.value).toBe("sparse+https://rsproxy.cn/index/");
    expect(rustup.testUrl).toContain("/dist/");
    expect(cargo.testUrl).toContain("/index/config.json");
    expect(matchingSourcePreset("cargo", rustup.value)).toBeUndefined();
  });

  it("matches harmless trailing slashes without conflating Go fallback policies or custom URLs", () => {
    expect(matchingSourcePreset("pip", "https://pypi.org/simple")?.id).toBe("official");
    expect(matchingSourcePreset("go", " https://goproxy.cn/ , direct ")?.id).toBe("goproxy-cn");
    expect(matchingSourcePreset("go", "https://goproxy.cn|direct")).toBeUndefined();
    expect(matchingSourcePreset("go", "https://goproxy.cn")).toBeUndefined();
    expect(matchingSourcePreset("npm", "https://registry.npmmirror.com/private")).toBeUndefined();
    expect(matchingSourcePreset("npm", null)).toBeUndefined();
  });
});
