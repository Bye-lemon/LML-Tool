import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { StaggerList } from "@/components/layout/motion";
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
        <StaggerList className="grid gap-2 sm:grid-cols-2" itemClassName="min-w-0">
          {[...presets, { id: "custom", label: "自定义地址", kind: "custom" }].map((preset) => (
            <Label
              key={preset.id}
              htmlFor={`source-preset-${source}-${preset.id}`}
              className={`interactive-card flex h-full cursor-pointer items-center gap-3 rounded-md border p-2 ${selectedId === preset.id ? "border-primary bg-primary/5" : "bg-card"} ${disabled ? "pointer-events-none opacity-50" : ""}`}
            >
              <RadioGroupItem id={`source-preset-${source}-${preset.id}`} value={preset.id} />
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span>{preset.label}</span>
                {current?.id === preset.id && <Badge variant="secondary">与读取值一致</Badge>}
              </span>
            </Label>
          ))}
        </StaggerList>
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
