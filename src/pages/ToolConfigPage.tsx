import { Suspense } from "react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { LazyConfigEditorPanel, LazyNavSyncSettings } from "./settings/settingsLazySections";
import { configFeature } from "./settings/settingsConstants";
export function ToolConfigContent({ featureId }: { featureId: string }) {
  return (
    <Suspense fallback={<SettingsFormSkeleton />}>
      {featureId === "nav-sync" ? (
        <>
          <ToolPageHead headingLevel={2} title="在线导航同步" />
          <LazyNavSyncSettings />
        </>
      ) : (
        <LazyConfigEditorPanel key={featureId} embedded feature={configFeature(featureId)} />
      )}
    </Suspense>
  );
}

export default function ToolConfigPage({ featureId, embedded = false }: { featureId: string; embedded?: boolean }) {
  if (embedded) return <ToolConfigContent featureId={featureId} />;
  return (
    <PageShell>
      <ToolConfigContent featureId={featureId} />
    </PageShell>
  );
}
