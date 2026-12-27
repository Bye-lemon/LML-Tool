import { lazy, type ComponentType } from "react";
import { SETTINGS_SECTIONS, type SettingsSectionId } from "./settingsConstants";

export const LazyStorageSettings = lazy(() => import("./StorageSettings"));
export const LazyNlpCacheSettings = lazy(() => import("./NlpCacheSettings"));
export const LazyNetworkProxySettings = lazy(() => import("./NetworkProxySettings"));
export const LazyGeneralSettings = lazy(() => import("./GeneralSettings"));
export const LazyMcpSettings = lazy(() => import("./McpSettings"));
export const LazyAgentIntegrationSettings = lazy(() => import("./AgentIntegrationSettings"));
export const LazyFeatureToggle = lazy(() => import("./FeatureToggle"));
export const LazyConfigBackupSettings = lazy(() => import("./ConfigBackupSettings"));
export const LazyActivityLogSettings = lazy(() => import("./ActivityLogSettings"));
export const LazyHealthCheckSettings = lazy(() => import("./HealthCheckSettings"));
export const LazyCrashReportSettings = lazy(() => import("./CrashReportSettings"));
export const LazyCliParitySettings = lazy(() => import("./CliParitySettings"));
export const LazyLicensesSettings = lazy(() => import("./LicensesSettings"));
export const LazyConfigEditorPanel = lazy(() => import("./ConfigEditorPanel"));

export const SETTINGS_LAZY_SECTION_IDS = SETTINGS_SECTIONS.map((section) => section.id);
export type SettingsLazySectionId = SettingsSectionId;
export function isLazySettingsSection(id: string): id is SettingsLazySectionId {
  return (SETTINGS_LAZY_SECTION_IDS as readonly string[]).includes(id);
}

export type SettingsLazyComponent = ComponentType<Record<string, never>>;

export const LazyLlmSettings = lazy(() => import("./LlmSettings"));
export const LazyImageGenSettings = lazy(() => import("./ImageGenSettings"));
export const LazyVoiceServiceSettings = lazy(() => import("./VoiceServiceSettings"));
export const LazyNavSyncSettings = lazy(() => import("./NavSyncSettings"));

export const LazyAppearanceSettings = lazy(() => import("./AppearanceSettings"));
