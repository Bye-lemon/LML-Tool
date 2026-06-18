import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { Menu } from "lucide-react";
import { PageEnter } from "@/components/layout/motion";
import { SettingsNav, SETTINGS_NAV_GROUPS, settingsSectionLabel } from "@/components/settings/SettingsNav";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SettingsSectionContent } from "./SettingsSectionContent";
import { GENERAL_SECTION_ID, type SettingsSectionId } from "./settingsConstants";
import type { AppOutletContext } from "@/AppLayout";
import { ROUTES } from "@/lib/routes";

const DEFAULT_SECTION = GENERAL_SECTION_ID;

function resolveSection(section?: string): SettingsSectionId {
  const allIds = SETTINGS_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));
  if (section && allIds.includes(section as SettingsSectionId)) {
    return section as SettingsSectionId;
  }
  return DEFAULT_SECTION;
}

export default function SettingsPage() {
  const { section: sectionParam } = useParams<{ section: string }>();
  const navigate = useNavigate();
  const { enabledToolIds, onChangeEnabledTools } = useOutletContext<AppOutletContext>();
  const activeSection = resolveSection(sectionParam);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (sectionParam && sectionParam !== activeSection) {
      navigate(ROUTES.settingsSection(activeSection), { replace: true });
    }
  }, [sectionParam, activeSection, navigate]);

  const setActiveSection = useCallback(
    (id: SettingsSectionId) => {
      navigate(ROUTES.settingsSection(id));
      setMobileNavOpen(false);
    },
    [navigate],
  );

  const sectionTitle = useMemo(() => settingsSectionLabel(activeSection), [activeSection]);

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <div className="bg-background sticky top-0 z-10 flex items-center gap-2 border-b px-4 py-3 md:hidden">
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="gap-2">
              <Menu className="h-4 w-4" />
              设置目录
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-[min(100%,300px)] gap-0 p-0">
            <SheetTitle className="sr-only">设置导航</SheetTitle>
            <SettingsNav activeSection={activeSection} onSelect={setActiveSection} className="h-full" />
          </SheetContent>
        </Sheet>
        <span className="truncate text-sm font-medium">{sectionTitle}</span>
      </div>

      <aside className="bg-card sticky top-0 hidden h-dvh w-56 shrink-0 flex-col self-start overflow-y-auto border-r md:flex lg:w-64">
        <SettingsNav activeSection={activeSection} onSelect={setActiveSection} className="h-full" />
      </aside>

      <section className="min-w-0 flex-1 overflow-x-hidden p-4 md:p-8" id="settings-content">
        <PageEnter key={activeSection} className="mx-auto max-w-3xl">
          <SettingsSectionContent
            activeSection={activeSection}
            enabledToolIds={enabledToolIds}
            onChangeEnabledTools={onChangeEnabledTools}
          />
        </PageEnter>
      </section>
    </div>
  );
}
