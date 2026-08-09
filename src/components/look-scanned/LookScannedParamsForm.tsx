import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { SCAN_PARAM_LIMITS, SCAN_PRESETS, type ScanParams, type ScanPresetId } from "@/lib/look-scanned";

interface LookScannedParamsFormProps {
  params: ScanParams;
  seedInput: string;
  onParamsChange: (next: ScanParams) => void;
  onSeedChange: (seed: string) => void;
  onApplyPreset: (id: ScanPresetId) => void;
  disabled?: boolean;
}

function RangeRow({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="grid grid-cols-[7.5rem_1fr_3rem] items-center gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-primary h-1.5 w-full"
        aria-label={label}
      />
      <span className="text-muted-foreground text-right text-xs tabular-nums">{display}</span>
    </label>
  );
}

export function LookScannedParamsForm({
  params,
  seedInput,
  onParamsChange,
  onSeedChange,
  onApplyPreset,
  disabled,
}: LookScannedParamsFormProps) {
  const patch = (partial: Partial<ScanParams>) => onParamsChange({ ...params, ...partial });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(SCAN_PRESETS) as ScanPresetId[]).map((id) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant="outline"
            className="h-7"
            disabled={disabled}
            onClick={() => onApplyPreset(id)}
          >
            {SCAN_PRESETS[id].label}
          </Button>
        ))}
      </div>

      <div className="flex flex-col gap-2.5">
        <RangeRow
          label="DPI"
          value={params.dpi}
          min={SCAN_PARAM_LIMITS.dpi.min}
          max={SCAN_PARAM_LIMITS.dpi.max}
          step={1}
          display={String(params.dpi)}
          disabled={disabled}
          onChange={(dpi) => patch({ dpi })}
        />
        <RangeRow
          label="倾斜 (°)"
          value={params.skew}
          min={SCAN_PARAM_LIMITS.skew.min}
          max={SCAN_PARAM_LIMITS.skew.max}
          step={0.1}
          display={params.skew.toFixed(1)}
          disabled={disabled}
          onChange={(skew) => patch({ skew })}
        />
        <RangeRow
          label="纸色"
          value={params.paperTone}
          min={0}
          max={1}
          step={0.01}
          display={params.paperTone.toFixed(2)}
          disabled={disabled}
          onChange={(paperTone) => patch({ paperTone })}
        />
        <RangeRow
          label="噪点"
          value={params.noise}
          min={0}
          max={1}
          step={0.01}
          display={params.noise.toFixed(2)}
          disabled={disabled}
          onChange={(noise) => patch({ noise })}
        />
        <RangeRow
          label="模糊 (σ)"
          value={params.blur}
          min={0}
          max={SCAN_PARAM_LIMITS.blur.max}
          step={0.1}
          display={params.blur.toFixed(1)}
          disabled={disabled}
          onChange={(blur) => patch({ blur })}
        />
        <RangeRow
          label="边缘阴影"
          value={params.edgeShadow}
          min={0}
          max={1}
          step={0.01}
          display={params.edgeShadow.toFixed(2)}
          disabled={disabled}
          onChange={(edgeShadow) => patch({ edgeShadow })}
        />
        <RangeRow
          label="JPEG 质量"
          value={params.jpegQuality}
          min={1}
          max={100}
          step={1}
          display={String(params.jpegQuality)}
          disabled={disabled}
          onChange={(jpegQuality) => patch({ jpegQuality })}
        />

        <div className="flex items-center justify-between gap-3 pt-1">
          <Label htmlFor="look-scanned-grayscale" className="text-muted-foreground text-xs">
            灰度
          </Label>
          <Switch
            id="look-scanned-grayscale"
            checked={params.grayscale}
            disabled={disabled}
            onCheckedChange={(grayscale) => patch({ grayscale })}
          />
        </div>

        <div className="flex flex-col gap-1.5 pt-1">
          <Label htmlFor="look-scanned-seed" className="text-muted-foreground text-xs">
            Seed（可空，默认由内容哈希）
          </Label>
          <Input
            id="look-scanned-seed"
            value={seedInput}
            disabled={disabled}
            placeholder="留空则自动"
            onChange={(e) => onSeedChange(e.target.value)}
            className="h-8 font-mono text-xs"
          />
        </div>
      </div>
    </div>
  );
}
