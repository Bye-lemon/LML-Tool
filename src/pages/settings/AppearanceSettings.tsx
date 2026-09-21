import { useState } from "react";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { RadioOptionGroup } from "@/components/settings/RadioOptionGroup";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAppTheme } from "@/components/theme-provider";
import { getThemeMode, type ThemeMode } from "@/lib/tools";
import { getAlwaysShowTableActions, setAlwaysShowTableActions } from "@/lib/toolbox-storage";
import { loadAccentMode, saveAccentMode } from "@/lib/windows-appearance";
const themeOptions: { value: ThemeMode; key: string }[] = [
  { value: "light", key: "亮色模式" },
  { value: "dark", key: "Dracula 深色" },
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
        footer="切换后立即生效，并记住当前主题模式。"
      >
        <RadioOptionGroup
          name="general-theme"
          className="responsive-metrics gap-2"
          aria-label="外观主题"
          value={themeMode}
          onChange={applyThemeChange}
          options={themeOptions.map((opt) => ({ value: opt.value, label: opt.key }))}
        />
        <div className="mt-4 flex items-center justify-between gap-4 rounded-lg border px-3 py-2">
          <div className="space-y-1">
            <Label htmlFor="windows-system-accent">跟随 Windows 强调色</Label>
            <p className="text-muted-foreground text-xs">关闭时使用主题强调色：浅色为蓝色，Dracula 深色为紫色。</p>
          </div>
          <Switch
            id="windows-system-accent"
            checked={systemAccent}
            onCheckedChange={(value) => {
              setSystemAccent(value);
              saveAccentMode(value ? "system" : "theme");
            }}
          />
        </div>
      </SettingsSection>

      <SettingsSection id="general-accessibility-title" title="界面操作" footer="更改后立即生效。">
        <div className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2">
          <div>
            <p className="text-sm font-medium">始终显示表格操作按钮</p>
            <p className="text-muted-foreground text-xs">关闭后 EC2 等表格仅在鼠标悬停在行上时显示操作（默认）。</p>
          </div>
          <Switch
            checked={alwaysShowActions}
            onCheckedChange={(checked) => {
              setAlwaysShowActions(checked);
              setAlwaysShowTableActions(checked);
            }}
            aria-label="始终显示表格操作按钮"
          />
        </div>
      </SettingsSection>
    </div>
  );
}
