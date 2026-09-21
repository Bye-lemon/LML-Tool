import { Button } from "@/components/ui/button";
import { WindowsSettingsIcon as Settings2 } from "@/components/ui/windows-glyph";
import { cn } from "@/lib/utils";
import { SETTINGS_SECTIONS, type SettingsSectionId } from "@/pages/settings/settingsConstants";

export const SETTINGS_NAV_GROUPS = [{ key: "settings", title: "设置", items: SETTINGS_SECTIONS }];
export function settingsSectionLabel(id: SettingsSectionId): string {
  return SETTINGS_SECTIONS.find((item) => item.id === id)?.label ?? "设置";
}
interface SettingsNavProps {
  activeSection: SettingsSectionId;
  onSelect: (id: SettingsSectionId) => void;
  className?: string;
  headerClassName?: string;
}
export function SettingsNav({ activeSection, onSelect, className, headerClassName }: SettingsNavProps) {
  return (
    <div className={cn("flex h-full flex-col", className)}>
      <div className={cn("flex items-center gap-2 border-b px-4 py-3", headerClassName)}>
        <Settings2 className="size-4" />
        <h2 className="text-sm font-semibold">设置</h2>
      </div>
      <nav aria-label="设置分类" className="space-y-1 p-2">
        {SETTINGS_SECTIONS.map((item) => (
          <Button
            variant="ghost"
            size="bare"
            key={item.id}
            type="button"
            aria-current={activeSection === item.id ? "page" : undefined}
            className={cn(
              "hover:bg-muted focus-visible:ring-ring w-full rounded-md px-3 py-2.5 text-left text-sm focus-visible:ring-2",
              activeSection === item.id && "windows-nav-indicator relative bg-[var(--selected)] font-medium",
            )}
            onClick={() => onSelect(item.id)}
          >
            {item.label}
          </Button>
        ))}
      </nav>
    </div>
  );
}
