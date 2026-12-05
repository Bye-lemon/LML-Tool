import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { PluginUpdateSettings } from "@/types/dsh-plugins";

interface SettingsPanelProps {
  value: PluginUpdateSettings;
  onChange: (next: PluginUpdateSettings) => void;
  disabled?: boolean;
  /** 对话框内使用时不再画外层卡片。 */
  bare?: boolean;
}

interface RowProps {
  id: string;
  label: string;
  description?: string;
  children: React.ReactNode;
}

function SettingsRow({ id, label, description, children }: RowProps) {
  return (
    <div className="border-border/60 flex items-center justify-between gap-4 border-b py-2.5 last:border-b-0">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        {description ? <p className="text-muted-foreground text-xs">{description}</p> : null}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}

export function SettingsPanel({ value, onChange, disabled, bare = false }: SettingsPanelProps) {
  const patch = (next: Partial<PluginUpdateSettings>) => onChange({ ...value, ...next });

  const body = (
    <>
      <SettingsRow id="safe-mode" label="安全模式" description="只安装补丁和次版本，跳过预发布">
        <Switch
          id="safe-mode"
          checked={value.safeMode}
          disabled={disabled}
          onCheckedChange={(checked) => patch({ safeMode: checked })}
        />
      </SettingsRow>
      <SettingsRow id="allow-prerelease" label="允许预发布版本" description="如 0.91.0-beta.2">
        <Switch
          id="allow-prerelease"
          checked={value.allowPrerelease}
          disabled={disabled}
          onCheckedChange={(checked) => patch({ allowPrerelease: checked })}
        />
      </SettingsRow>
      <SettingsRow id="stop-runtime" label="安装前停止占用进程" description="如 open-artifact 的 daemon">
        <Switch
          id="stop-runtime"
          checked={value.stopRuntime}
          disabled={disabled}
          onCheckedChange={(checked) => patch({ stopRuntime: checked })}
        />
      </SettingsRow>
      <SettingsRow id="verify-runtime" label="安装后拉起并校验" description="检查 daemon 版本与健康接口">
        <Switch
          id="verify-runtime"
          checked={value.verifyRuntime}
          disabled={disabled}
          onCheckedChange={(checked) => patch({ verifyRuntime: checked })}
        />
      </SettingsRow>
      <SettingsRow id="auto-snapshot" label="总是创建回滚快照" description="写入 package.json 与锁文件之前">
        <Switch
          id="auto-snapshot"
          checked={value.autoSnapshot}
          disabled={disabled}
          onCheckedChange={(checked) => patch({ autoSnapshot: checked })}
        />
      </SettingsRow>
      <SettingsRow id="release-age" label="发布隔离期" description="新版本发布不足该时长时默认不安装">
        <div className="flex items-center gap-1.5">
          <Input
            id="release-age"
            type="number"
            min={0}
            max={720}
            step={1}
            inputMode="numeric"
            value={value.minReleaseAgeHours}
            disabled={disabled}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              patch({ minReleaseAgeHours: Number.isFinite(parsed) ? Math.max(0, Math.min(720, parsed)) : 0 });
            }}
            className="h-8 w-20 font-mono tabular-nums"
          />
          <span className="text-muted-foreground text-xs">小时</span>
        </div>
      </SettingsRow>
    </>
  );

  if (bare) return <div>{body}</div>;

  return (
    <Card>
      <CardHeader className="pb-1">
        <CardTitle className="text-sm">更新规则</CardTitle>
        <CardDescription>规则在下次检查与预演时生效</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
