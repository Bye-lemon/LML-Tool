import { DEFAULT_WEBSTACK_MIRROR_URL } from "@/app/webstack";
import { normalizeLlmSettings } from "@/lib/llm-settings";
import { getThemeMode, type ThemeMode } from "@/lib/tools";
import type { GeneralFormValues, GeneralSettingsPageValues } from "@/pages/settings/config-forms/schemas";
import type { GeneralSettingsPayload } from "./settingsUtils";

export function payloadToGeneralForm(cfg: GeneralSettingsPayload): GeneralFormValues {
  const themeFromCfg = cfg.theme_mode;
  const themeMode: ThemeMode =
    getThemeMode() !== "system"
      ? getThemeMode()
      : themeFromCfg === "light" || themeFromCfg === "dark" || themeFromCfg === "system"
        ? themeFromCfg
        : getThemeMode();

  return {
    closeBehavior: cfg.close_behavior === "exit" ? "exit" : "to_tray",
    autostartEnabled: !!cfg.autostart_enabled,
    startMinimized: !!cfg.start_minimized,
    themeMode,
    webstackMirrorUrl:
      typeof cfg.webstack_mirror_url === "string" && cfg.webstack_mirror_url.trim()
        ? cfg.webstack_mirror_url.trim()
        : DEFAULT_WEBSTACK_MIRROR_URL,
    webstackSyncIntervalMinutes:
      typeof cfg.webstack_sync_interval_minutes === "number" ? cfg.webstack_sync_interval_minutes : 0,
  };
}

export function llmDataToFormFields(
  llmData: unknown,
): Pick<GeneralSettingsPageValues, "base_url" | "api_key" | "model"> {
  const llmCfg = normalizeLlmSettings(llmData) as Pick<GeneralSettingsPageValues, "base_url" | "api_key" | "model">;
  return {
    base_url: llmCfg.base_url || "",
    api_key: llmCfg.api_key || "",
    model: llmCfg.model || "",
  };
}

export function toGeneralSettingsPageForm(
  general: GeneralSettingsPayload,
  llmData: unknown,
): GeneralSettingsPageValues {
  return {
    ...payloadToGeneralForm(general),
    ...llmDataToFormFields(llmData),
  };
}

export function generalFormToPayloadPatch(
  values: GeneralSettingsPageValues,
  current: GeneralSettingsPayload,
): GeneralSettingsPayload {
  const theme_mode = values.themeMode === "light" || values.themeMode === "dark" ? values.themeMode : "system";

  return {
    ...current,
    close_behavior: values.closeBehavior,
    autostart_enabled: values.autostartEnabled,
    start_minimized: values.startMinimized,
    theme_mode,
    webstack_mirror_url: values.webstackMirrorUrl.trim() || DEFAULT_WEBSTACK_MIRROR_URL,
    webstack_sync_interval_minutes: Math.min(10080, Math.max(0, values.webstackSyncIntervalMinutes || 0)),
  };
}

export function readLlmFromPageForm(values: GeneralSettingsPageValues) {
  return normalizeLlmSettings({
    base_url: values.base_url.trim(),
    api_key: values.api_key.trim(),
    model: values.model.trim(),
  });
}
