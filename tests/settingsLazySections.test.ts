import { describe, expect, it } from "vitest";
import {
  isLazySettingsSection,
  SETTINGS_LAZY_SECTION_IDS,
} from "../src/pages/settings/settingsLazySections";
import {
  AGENT_INTEGRATION_SECTION_ID,
  CONFIG_BACKUP_SECTION_ID,
  FEATURE_TOGGLE_SECTION_ID,
  GENERAL_SECTION_ID,
  MCP_SECTION_ID,
} from "../src/pages/settings/settingsConstants";

describe("settingsLazySections", () => {
  it("identifies lazy sections", () => {
    expect(isLazySettingsSection(GENERAL_SECTION_ID)).toBe(true);
    expect(isLazySettingsSection(MCP_SECTION_ID)).toBe(true);
    expect(isLazySettingsSection(AGENT_INTEGRATION_SECTION_ID)).toBe(true);
    expect(isLazySettingsSection(FEATURE_TOGGLE_SECTION_ID)).toBe(true);
    expect(isLazySettingsSection(CONFIG_BACKUP_SECTION_ID)).toBe(true);
  });

  it("rejects config editor sections", () => {
    expect(isLazySettingsSection("network")).toBe(false);
    expect(isLazySettingsSection("full")).toBe(false);
  });

  it("lists expected lazy section ids", () => {
    expect(SETTINGS_LAZY_SECTION_IDS).toEqual([
      GENERAL_SECTION_ID,
      MCP_SECTION_ID,
      AGENT_INTEGRATION_SECTION_ID,
      FEATURE_TOGGLE_SECTION_ID,
      CONFIG_BACKUP_SECTION_ID,
    ]);
  });
});
