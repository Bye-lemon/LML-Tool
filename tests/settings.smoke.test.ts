import { describe, expect, it } from "vitest";
import { SETTINGS_NAV_GROUPS } from "../src/components/settings/SettingsNav";
import { hasReactConfigForm } from "../src/pages/settings/config-forms/registry";
import { generalSettingsPageSchema } from "../src/pages/settings/config-forms/schemas";
import { toGeneralSettingsPageForm } from "../src/pages/settings/generalFormMappers";
import { SETTINGS_LAZY_SECTION_IDS } from "../src/pages/settings/settingsLazySections";
import { CONFIG_FEATURES } from "../src/pages/settings/settingsConstants";

describe("settings smoke", () => {
  it("navigation contains the six global categories, excluding tool-owned editors", () => {
    const navIds = SETTINGS_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));
    expect(navIds).toEqual(["general", "ai", "data", "backup", "diagnostics", "about"]);
    for (const id of SETTINGS_LAZY_SECTION_IDS) {
      expect(navIds).toContain(id);
    }
    for (const feature of CONFIG_FEATURES) {
      expect(navIds).not.toContain(feature.id);
    }
  });

  it("config features with react forms are registered", () => {
    for (const feature of CONFIG_FEATURES) {
      if (feature.id === "full") continue;
      expect(hasReactConfigForm(feature.id)).toBe(true);
    }
  });

  it("merged general settings schema validates page form", () => {
    const values = toGeneralSettingsPageForm(
      {
        close_behavior: "to_tray",
        autostart_enabled: true,
        start_minimized: false,
        theme_mode: "dark",
        webstack_mirror_url: "https://example.com/mirror.yaml",
        webstack_sync_interval_minutes: 30,
      },
      { base_url: "https://api.example.com/v1", api_key: "sk-test", model: "gpt-4" },
    );
    expect(generalSettingsPageSchema.safeParse(values).success).toBe(true);
  });

  it("rejects general settings page without model", () => {
    const values = toGeneralSettingsPageForm({}, { base_url: "", api_key: "", model: "" });
    expect(generalSettingsPageSchema.safeParse(values).success).toBe(false);
  });
});
