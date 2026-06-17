import { afterEach, describe, expect, it, vi } from "vitest";

import * as tools from "../src/lib/tools";

import {

  generalFormToPayloadPatch,

  payloadToGeneralForm,

  readLlmFromPageForm,

  toGeneralSettingsPageForm,

} from "../src/pages/settings/generalFormMappers";



describe("payloadToGeneralForm", () => {

  afterEach(() => {

    vi.restoreAllMocks();

  });



  it("maps close behavior and defaults webstack url", () => {

    vi.spyOn(tools, "getThemeMode").mockReturnValue("dark");



    const form = payloadToGeneralForm({

      close_behavior: "exit",

      autostart_enabled: true,

      start_minimized: true,

      theme_mode: "light",

      webstack_mirror_url: "",

      webstack_sync_interval_minutes: 15,

    });



    expect(form.closeBehavior).toBe("exit");

    expect(form.autostartEnabled).toBe(true);

    expect(form.webstackMirrorUrl).toContain("https://");

    expect(form.webstackSyncIntervalMinutes).toBe(15);

  });

});



describe("generalFormToPayloadPatch", () => {

  it("clamps webstack sync interval", () => {

    const current = { close_behavior: "to_tray" };

    const patch = generalFormToPayloadPatch(

      {

        closeBehavior: "to_tray",

        autostartEnabled: false,

        startMinimized: false,

        themeMode: "system",

        webstackMirrorUrl: "https://example.com/mirror.yaml",

        webstackSyncIntervalMinutes: 99999,

        base_url: "",

        api_key: "",

        model: "gpt-4",

      },

      current,

    );

    expect(patch.webstack_sync_interval_minutes).toBe(10080);

  });

});



describe("readLlmFromPageForm", () => {

  it("trims llm fields", () => {

    const llm = readLlmFromPageForm({

      closeBehavior: "to_tray",

      autostartEnabled: false,

      startMinimized: false,

      themeMode: "system",

      webstackMirrorUrl: "https://example.com",

      webstackSyncIntervalMinutes: 0,

      base_url: " https://api.example.com ",

      api_key: " sk-test ",

      model: " gpt-4 ",

    });

    expect(llm.base_url).toBe("https://api.example.com");

    expect(llm.api_key).toBe("sk-test");

    expect(llm.model).toBe("gpt-4");

  });

});



describe("toGeneralSettingsPageForm", () => {

  afterEach(() => {

    vi.restoreAllMocks();

  });



  it("merges general and llm fields", () => {

    vi.spyOn(tools, "getThemeMode").mockReturnValue("system");



    const values = toGeneralSettingsPageForm(

      { close_behavior: "to_tray", theme_mode: "dark" },

      { base_url: "https://api.example.com", api_key: "k", model: "gpt-4" },

    );

    expect(values.themeMode).toBe("dark");

    expect(values.model).toBe("gpt-4");

  });

});


