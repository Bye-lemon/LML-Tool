import { Suspense } from "react";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { AppUpdateSection } from "@/components/settings/AppUpdateSection";
import { WorkspaceRecoverySettings } from "@/components/settings/WorkspaceRecoverySettings";
import { SectionTabs } from "@/components/settings/SectionTabs";
import { settingsSectionLabel } from "@/components/settings/SettingsNav";
import { configFeature, type SettingsSectionId } from "./settingsConstants";
import * as Sections from "./settingsLazySections";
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
    <>
      {activeSection !== "backup" && <ToolPageHead title={settingsSectionLabel(activeSection)} />}
      <Suspense fallback={<SettingsFormSkeleton />}>
        {activeSection === "general" && (
          <SectionTabs
            items={[
              { id: "appearance", label: "外观与操作", content: <Sections.LazyAppearanceSettings /> },
              { id: "startup", label: "启动与关闭", content: <Sections.LazyGeneralSettings /> },
              {
                id: "tools",
                label: "工具可见性",
                content: (
                  <Sections.LazyFeatureToggle
                    enabledToolIds={enabledToolIds}
                    onChangeEnabledTools={onChangeEnabledTools}
                  />
                ),
              },
            ]}
          />
        )}
        {activeSection === "ai" && (
          <SectionTabs
            items={[
              { id: "automation", label: "页面自动化", content: <Sections.LazyLlmSettings /> },
              {
                id: "image",
                label: "图像生成服务",
                content: (
                  <Sections.LazyConfigEditorPanel
                    embedded
                    feature={{ ...configFeature("image-gen"), label: "图像生成服务" }}
                  />
                ),
              },
              { id: "mcp", label: "MCP 服务", content: <Sections.LazyMcpSettings /> },
              { id: "clients", label: "外部客户端接入", content: <Sections.LazyAgentIntegrationSettings /> },
            ]}
          />
        )}
        {activeSection === "data" && (
          <SectionTabs
            items={[
              { id: "storage", label: "空间与位置", content: <Sections.LazyStorageSettings /> },
              { id: "nlp-cache", label: "NLP 缓存位置", content: <Sections.LazyNlpCacheSettings /> },
              { id: "downloads", label: "NLP 下载代理", content: <Sections.LazyNetworkProxySettings /> },
              { id: "drafts", label: "草稿恢复", content: <WorkspaceRecoverySettings /> },
            ]}
          />
        )}
        {activeSection === "backup" && <Sections.LazyConfigBackupSettings />}
        {activeSection === "diagnostics" && (
          <SectionTabs
            items={[
              { id: "health", label: "健康检查", content: <Sections.LazyHealthCheckSettings /> },
              { id: "crashes", label: "崩溃报告", content: <Sections.LazyCrashReportSettings /> },
              { id: "logs", label: "操作日志", content: <Sections.LazyActivityLogSettings /> },
              {
                id: "advanced",
                label: "高级",
                content: (
                  <details className="rounded-lg border p-4">
                    <summary className="cursor-pointer text-sm font-semibold">编辑完整配置</summary>
                    <div className="mt-4">
                      <Sections.LazyConfigEditorPanel embedded feature={configFeature("full")} />
                    </div>
                  </details>
                ),
              },
            ]}
          />
        )}
        {activeSection === "about" && (
          <SectionTabs
            items={[
              { id: "updates", label: "版本与更新", content: <AppUpdateSection /> },
              { id: "cli", label: "CLI 使用帮助", content: <Sections.LazyCliParitySettings /> },
              { id: "licenses", label: "第三方许可证", content: <Sections.LazyLicensesSettings /> },
            ]}
          />
        )}
      </Suspense>
    </>
  );
}
