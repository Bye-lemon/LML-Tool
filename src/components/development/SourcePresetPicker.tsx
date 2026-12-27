import { ExternalLink } from "@/components/ui/fluent-icons";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { matchingSourcePreset, sourcePresets } from "@/lib/development-source-presets";
import { isTauriRuntime } from "@/lib/tools-constants";
import { openUrl } from "@/lib/tauri-commands";
import { cn } from "@/lib/utils";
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
  const options: { id: string; label: string; value?: string }[] = [...presets, { id: "custom", label: "自定义地址" }];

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
        className="grid gap-2 @min-[34rem]/source:grid-cols-2"
      >
        {options.map((option) => {
          const isSelected = selectedId === option.id;
          const isCurrent = current?.id === option.id;
          return (
            <Label
              key={option.id}
              htmlFor={`source-preset-${source}-${option.id}`}
              className={cn(
                "focus-within:border-primary/60 flex min-h-14 min-w-0 cursor-pointer flex-col justify-center gap-1 rounded-md border px-3 py-2 text-left font-normal transition-colors",
                isSelected
                  ? "bg-selected border-primary/50"
                  : "border-border hover:bg-accent/60 bg-[var(--surface-inset)]",
                disabled && "pointer-events-none opacity-50",
              )}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <RadioGroupItem
                    id={`source-preset-${source}-${option.id}`}
                    value={option.id}
                    aria-label={option.label}
                  />
                  <span className="truncate text-[13px] font-medium">{option.label}</span>
                </span>
                {isCurrent ? (
                  <Badge variant="success" size="sm" className="shrink-0">
                    当前
                  </Badge>
                ) : null}
              </div>
              {option.value ? (
                <span className="text-muted-foreground truncate pl-6 font-mono text-[11px]" title={option.value}>
                  {option.value}
                </span>
              ) : null}
            </Label>
          );
        })}
      </RadioGroup>
      {selected ? (
        <div className="flex items-center justify-end text-xs">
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
      ) : null}
    </div>
  );
}
