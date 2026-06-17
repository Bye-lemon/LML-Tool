import { describe, expect, it } from "vitest";
import { hasReactConfigForm } from "../src/pages/settings/config-forms/registry";
import { CONFIG_FEATURES } from "../src/pages/settings/settingsConstants";

describe("config form registry", () => {
  it("has react forms for editable config features except full", () => {
    for (const feature of CONFIG_FEATURES) {
      if (feature.id === "full") {
        expect(hasReactConfigForm(feature.id)).toBe(false);
      } else {
        expect(hasReactConfigForm(feature.id)).toBe(true);
      }
    }
  });
});
