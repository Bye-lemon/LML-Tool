import { afterEach, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { loadImageGenModels, saveImageGenModels } from "@/lib/image-gen-preferences";

afterEach(() => {
  cleanup();
  localStorage.removeItem("lml-tool.image-gen.models.v1");
  vi.restoreAllMocks();
});

it("round trips model choices per service across reloads", () => {
  expect(saveImageGenModels({ first: "gpt-image-2.5", second: "custom-model" })).toBe(true);
  expect(loadImageGenModels()).toEqual({ first: "gpt-image-2.5", second: "custom-model" });
});

it("ignores malformed saved values without preventing generation", () => {
  localStorage.setItem("lml-tool.image-gen.models.v1", '{"first":"gpt-image-2.5","second":42}');
  expect(loadImageGenModels()).toEqual({ first: "gpt-image-2.5" });
  localStorage.setItem("lml-tool.image-gen.models.v1", "invalid json");
  expect(loadImageGenModels()).toEqual({});
});

it("reports storage failures", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  expect(saveImageGenModels({ first: "gpt-image-2.5" })).toBe(false);
});
