import { lazy, type ComponentType } from "react";
import {
  AGENT_INTEGRATION_SECTION_ID,
  CONFIG_BACKUP_SECTION_ID,
  FEATURE_TOGGLE_SECTION_ID,
  GENERAL_SECTION_ID,
  MCP_SECTION_ID,
  type SettingsSectionId,
} from "./settingsConstants";

export const LazyNlpCacheSettings = lazy(() => import("./NlpCacheSettings"));
export const LazyNetworkProxySettings = lazy(() => import("./NetworkProxySettings"));
export const LazyGeneralSettings = lazy(() => import("./GeneralSettings"));
export const LazyMcpSettings = lazy(() => import("./McpSettings"));
export const LazyAgentIntegrationSettings = lazy(() => import("./AgentIntegrationSettings"));
export const LazyFeatureToggle = lazy(() => import("./FeatureToggle"));
export const LazyConfigBackupSettings = lazy(() => import("./ConfigBackupSettings"));
export const LazyActivityLogSettings = lazy(() => import("./ActivityLogSettings"));
export const LazyHealthCheckSettings = lazy(() => import("./HealthCheckSettings"));
export const LazyCliParitySettings = lazy(() => import("./CliParitySettings"));
export const LazyConfigEditorPanel = lazy(() => import("./ConfigEditorPanel"));

export const SETTINGS_LAZY_SECTION_IDS = [
  GENERAL_SECTION_ID,
  MCP_SECTION_ID,
  AGENT_INTEGRATION_SECTION_ID,
  FEATURE_TOGGLE_SECTION_ID,
  CONFIG_BACKUP_SECTION_ID,
] as const satisfies readonly SettingsSectionId[];

export type SettingsLazySectionId = (typeof SETTINGS_LAZY_SECTION_IDS)[number];

export function isLazySettingsSection(id: SettingsSectionId): id is SettingsLazySectionId {
  return (SETTINGS_LAZY_SECTION_IDS as readonly string[]).includes(id);
}

export type SettingsLazyComponent = ComponentType<Record<string, never>>;
