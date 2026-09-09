import { describe, expect, it } from "vitest";
import { isLazySettingsSection, SETTINGS_LAZY_SECTION_IDS } from "../src/pages/settings/settingsLazySections";
describe("settings categories", () => {
  it("recognizes only the new global categories", () => {
    expect(SETTINGS_LAZY_SECTION_IDS).toEqual(["general", "ai", "data", "backup", "diagnostics", "about"]);
    for (const id of SETTINGS_LAZY_SECTION_IDS) expect(isLazySettingsSection(id)).toBe(true);
    for (const id of ["network", "full", "mcp", "nlp-cache", "env", "config-backup"])
      expect(isLazySettingsSection(id)).toBe(false);
  });
});
