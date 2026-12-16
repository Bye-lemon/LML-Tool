import { ExternalLink } from "@/components/ui/fluent-icons";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { matchingSourcePreset, sourcePresets } from "@/lib/development-source-presets";
import { isTauriRuntime } from "@/lib/tools-constants";
import { openUrl } from "@/lib/tauri-commands";
import type { DevelopmentSourcePreset } from "@/lib/development-source-presets";

export function SourcePresetPicker({
  source,
  currentValue,
  selectedId,
  disabled,
  onSelect,
  onError,
}: {
  source: string;
  currentValue: string | null;
  selectedId: string | null;
  disabled: boolean;
  onSelect: (preset: DevelopmentSourcePreset | null) => void;
  onError: (message: string) => void;
}) {
  const presets = sourcePresets(source);
  const current = matchingSourcePreset(source, currentValue);
  const selected = presets.find((preset) => preset.id === selectedId);
  const options: { id: string; label: string; value?: string; note?: string }[] = [
    ...presets,
    { id: "custom", label: "自定义地址" },
  ];
  return (
    <div className="space-y-2">
      <p id="development-source-presets-label" className="sr-only">
        软件源预设
      </p>
      <RadioGroup
        aria-labelledby="development-source-presets-label"
        value={selectedId ?? ""}
        disabled={disabled}
        onValueChange={(id) => onSelect(presets.find((preset) => preset.id === id) ?? null)}
      >
        <div className="rounded-md border">
          {options.map((option) => (
            <WorkbenchListRow
              key={option.id}
              className={disabled ? "pointer-events-none opacity-50" : undefined}
              title={
                <Label
                  htmlFor={`source-preset-${source}-${option.id}`}
                  className="flex cursor-pointer items-center gap-2"
                >
                  <RadioGroupItem id={`source-preset-${source}-${option.id}`} value={option.id} />
                  <span>{option.label}</span>
                </Label>
              }
              description={option.value}
              meta={
                current?.id === option.id ? (
                  <span className="text-muted-foreground text-xs">与读取值一致</span>
                ) : undefined
              }
              actions={
                option.note ? <span className="text-muted-foreground max-w-60 text-xs">{option.note}</span> : undefined
              }
            />
          ))}
        </div>
      </RadioGroup>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <p className="text-muted-foreground">选择只填入草稿，确认预览后才写入配置。</p>
        {selected && (
          <div className="space-y-2 text-xs">
            {selected.note && <p className="text-muted-foreground">{selected.note}</p>}
            <a
              href={selected.documentationUrl}
              target="_blank"
              rel="noreferrer"
              className="text-primary inline-flex items-center gap-1 underline underline-offset-4"
              onClick={(event) => {
                if (isTauriRuntime()) {
                  event.preventDefault();
                  void openUrl(selected.documentationUrl).catch((error: unknown) => onError(String(error)));
                }
              }}
            >
              {selected.label}使用说明
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
