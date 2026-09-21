import { useState } from "react";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { RadioOptionGroup } from "@/components/settings/RadioOptionGroup";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { Palette, MousePointer2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useAppTheme } from "@/components/theme-provider";
import { getThemeMode, type ThemeMode } from "@/lib/tools";
import { getAlwaysShowTableActions, setAlwaysShowTableActions } from "@/lib/toolbox-storage";
import { loadAccentMode, saveAccentMode } from "@/lib/windows-appearance";
const themeOptions: { value: ThemeMode; key: string }[] = [
  { value: "light", key: "浅色模式" },
  { value: "dark", key: "深色模式" },
  { value: "system", key: "跟随系统" },
];
export default function AppearanceSettings() {
  const { setThemeMode: applyThemeMode } = useAppTheme();
  const [themeMode, setThemeMode] = useState<ThemeMode>(getThemeMode);
  const [systemAccent, setSystemAccent] = useState(() => loadAccentMode() === "system");
  const [alwaysShowActions, setAlwaysShowActions] = useState(getAlwaysShowTableActions);
  const applyThemeChange = (mode: ThemeMode) => {
    applyThemeMode(mode);
    setThemeMode(mode);
  };
  return (
    <div className="responsive-panels items-start">
      <SettingsSection
        id="general-theme-title"
        title="外观主题"
        hint="Windows 高对比度开启时，优先使用系统对比色并关闭 Mica。"
      >
        <RadioOptionGroup
          name="general-theme"
          className="responsive-metrics gap-2"
          aria-label="外观主题"
          value={themeMode}
          onChange={applyThemeChange}
          options={themeOptions.map((opt) => ({ value: opt.value, label: opt.key }))}
        />
        <SettingsRow
          title="跟随 Windows 强调色"
          htmlFor="windows-system-accent"
          icon={<Palette className="size-5" />}
          description="关闭时使用 Windows 默认蓝色；开启时随系统强调色变化。"
        >
          <Switch
            id="windows-system-accent"
            checked={systemAccent}
            onCheckedChange={(value) => {
              setSystemAccent(value);
              saveAccentMode(value ? "system" : "theme");
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection id="general-accessibility-title" title="界面操作">
        <SettingsRow
          title="始终显示表格操作按钮"
          htmlFor="windows-table-actions"
          icon={<MousePointer2 className="size-5" />}
          description="关闭后 EC2 等表格仅在鼠标悬停在行上时显示操作（默认）。"
        >
          <Switch
            id="windows-table-actions"
            checked={alwaysShowActions}
            onCheckedChange={(checked) => {
              setAlwaysShowActions(checked);
              setAlwaysShowTableActions(checked);
            }}
            aria-label="始终显示表格操作按钮"
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
