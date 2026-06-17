import { describe, expect, it } from "vitest";
import { normalizeLlmSettings } from "../src/lib/llm-settings";

describe("normalizeLlmSettings", () => {
  it("returns empty strings for invalid input", () => {
    expect(normalizeLlmSettings(null)).toEqual({ base_url: "", api_key: "", model: "" });
    expect(normalizeLlmSettings(undefined)).toEqual({ base_url: "", api_key: "", model: "" });
    expect(normalizeLlmSettings("bad")).toEqual({ base_url: "", api_key: "", model: "" });
  });

  it("coerces non-string fields to empty strings", () => {
    expect(normalizeLlmSettings({ base_url: 1, api_key: null, model: false })).toEqual({
      base_url: "",
      api_key: "",
      model: "",
    });
  });

  it("preserves valid string fields", () => {
    expect(
      normalizeLlmSettings({
        base_url: "https://api.example.com",
        api_key: "sk-test",
        model: "gpt-4",
      }),
    ).toEqual({
      base_url: "https://api.example.com",
      api_key: "sk-test",
      model: "gpt-4",
    });
  });
});
