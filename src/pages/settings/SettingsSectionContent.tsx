import { Suspense } from "react";
import { Navigate } from "react-router-dom";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import {
  CONFIG_FEATURES,
  AGENT_INTEGRATION_SECTION_ID,
  ACTIVITY_LOG_SECTION_ID,
  CLI_PARITY_SECTION_ID,
  CONFIG_BACKUP_SECTION_ID,
  FEATURE_TOGGLE_SECTION_ID,
  GENERAL_SECTION_ID,
  HEALTH_CHECK_SECTION_ID,
  MCP_SECTION_ID,
  type SettingsSectionId,
} from "./settingsConstants";
import {
  LazyAgentIntegrationSettings,
  LazyActivityLogSettings,
  LazyCliParitySettings,
  LazyConfigBackupSettings,
  LazyConfigEditorPanel,
  LazyFeatureToggle,
  LazyGeneralSettings,
  LazyNlpCacheSettings,
  LazyNetworkProxySettings,
  LazyHealthCheckSettings,
  LazyMcpSettings,
} from "./settingsLazySections";
import type { AppOutletContext } from "@/AppLayout";

interface SettingsSectionContentProps {
  activeSection: SettingsSectionId;
  enabledToolIds: AppOutletContext["enabledToolIds"];
  onChangeEnabledTools: AppOutletContext["onChangeEnabledTools"];
}

export function SettingsSectionContent({
  activeSection,
  enabledToolIds,
  onChangeEnabledTools,
}: SettingsSectionContentProps) {
  return (
    <Suspense fallback={<SettingsFormSkeleton />}>
      {activeSection === "mirrors" && <Navigate to="/mirrors" replace />}
      {activeSection === "nlp-cache" && <LazyNlpCacheSettings />}
      {activeSection === "network-proxy" && <LazyNetworkProxySettings />}
      {activeSection === GENERAL_SECTION_ID && <LazyGeneralSettings />}
      {activeSection === MCP_SECTION_ID && <LazyMcpSettings />}
      {activeSection === AGENT_INTEGRATION_SECTION_ID && <LazyAgentIntegrationSettings />}
      {activeSection === FEATURE_TOGGLE_SECTION_ID && (
        <LazyFeatureToggle enabledToolIds={enabledToolIds} onChangeEnabledTools={onChangeEnabledTools} />
      )}
      {activeSection === CONFIG_BACKUP_SECTION_ID && <LazyConfigBackupSettings />}
      {activeSection === ACTIVITY_LOG_SECTION_ID && <LazyActivityLogSettings />}
      {activeSection === HEALTH_CHECK_SECTION_ID && <LazyHealthCheckSettings />}
      {activeSection === CLI_PARITY_SECTION_ID && <LazyCliParitySettings />}
      {CONFIG_FEATURES.map((feature) =>
        activeSection === feature.id ? <LazyConfigEditorPanel key={feature.id} feature={feature} /> : null,
      )}
    </Suspense>
  );
}
