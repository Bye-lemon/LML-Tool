import { useCallback, useMemo, useState } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { Menu } from "@/components/ui/fluent-icons";
import { PageEnter } from "@/components/layout/motion";
import { SettingsNav, settingsSectionLabel } from "@/components/settings/SettingsNav";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { SettingsSectionContent } from "./SettingsSectionContent";
import type { SettingsSectionId } from "./settingsConstants";
import type { AppOutletContext } from "@/AppLayout";
import { ROUTES } from "@/lib/routes";

export default function SettingsPage({ activeSection }: { activeSection: SettingsSectionId }) {
  const navigate = useNavigate();
  const { enabledToolIds, onChangeEnabledTools } = useOutletContext<AppOutletContext>();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const setActiveSection = useCallback(
    (id: SettingsSectionId) => {
      navigate(ROUTES.settingsSection(id));
      setMobileNavOpen(false);
    },
    [navigate],
  );

  const sectionTitle = useMemo(() => settingsSectionLabel(activeSection), [activeSection]);

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <div className="bg-background z-10 flex shrink-0 items-center gap-2 border-b px-4 py-3 lg:hidden">
        {/* eslint-disable-next-line jsx-a11y/no-autofocus -- Vaul must move focus into this user-opened modal. */}
        <Drawer open={mobileNavOpen} onOpenChange={setMobileNavOpen} direction="left" autoFocus>
          <DrawerTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="gap-2">
              <Menu className="h-4 w-4" />
              设置目录
            </Button>
          </DrawerTrigger>
          <DrawerContent className="fixed inset-y-0 right-auto left-0 mt-0 h-full w-[min(100%,300px)] rounded-none rounded-r-[10px] border-r [&>.bg-muted]:hidden">
            <DrawerTitle className="sr-only">设置导航</DrawerTitle>
            <SettingsNav activeSection={activeSection} onSelect={setActiveSection} className="h-full" />
          </DrawerContent>
        </Drawer>
        <span className="truncate text-sm font-medium">{sectionTitle}</span>
      </div>

      <aside className="bg-card hidden h-full w-56 shrink-0 flex-col overflow-y-auto border-r lg:flex xl:w-64">
        <SettingsNav activeSection={activeSection} onSelect={setActiveSection} className="h-full" />
      </aside>

      <section className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3 lg:p-4" id="settings-content">
        <PageEnter key={activeSection} className="mx-auto w-full max-w-[100rem]">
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
