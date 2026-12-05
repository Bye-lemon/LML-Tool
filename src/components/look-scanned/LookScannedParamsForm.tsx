import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { SCAN_PARAM_LIMITS, SCAN_PRESETS, type ScanParams, type ScanPresetId } from "@/lib/look-scanned";
import { useActionFocusRecovery } from "@/hooks/useActionFocusRecovery";
import { useRef } from "react";

interface LookScannedParamsFormProps {
  params: ScanParams;
  seedInput: string;
  onParamsChange: (next: ScanParams) => void;
  onSeedChange: (seed: string) => void;
  onApplyPreset: (id: ScanPresetId) => void;
  disabled?: boolean;
}

export function LookScannedParamsForm({
  params,
  seedInput,
  onParamsChange,
  onSeedChange,
  onApplyPreset,
  disabled,
}: LookScannedParamsFormProps) {
  const controlsRef = useRef<HTMLDivElement>(null);
  const recoverFocus = useActionFocusRecovery(disabled);
  const changeParams = (action: () => void) => {
    const active = document.activeElement;
    const origin = active instanceof HTMLElement && controlsRef.current?.contains(active) ? active : null;
    recoverFocus(origin, action);
  };
  const patch = (partial: Partial<ScanParams>) => changeParams(() => onParamsChange({ ...params, ...partial }));

  return (
    <div ref={controlsRef} className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(SCAN_PRESETS) as ScanPresetId[]).map((id) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant="outline"
            className="h-8"
            disabled={disabled}
            onClick={() => changeParams(() => onApplyPreset(id))}
          >
            {SCAN_PRESETS[id].label}
          </Button>
        ))}
      </div>

      <div className="flex flex-col gap-2.5">
        <VisualParamRow
          label="DPI"
          hint="栅格化密度：调大更清晰，文件更大、导出更慢。"
          value={params.dpi}
          min={SCAN_PARAM_LIMITS.dpi.min}
          max={SCAN_PARAM_LIMITS.dpi.max}
          step={1}
          disabled={disabled}
          onChange={(dpi) => patch({ dpi })}
        />
        <VisualParamRow
          label="倾斜 (°)"
          hint="模拟扫描时的轻微旋转。"
          value={params.skew}
          min={SCAN_PARAM_LIMITS.skew.min}
          max={SCAN_PARAM_LIMITS.skew.max}
          step={0.1}
          disabled={disabled}
          onChange={(skew) => patch({ skew })}
        />
        <VisualParamRow
          label="纸色"
          hint="纸张暖黄／旧纸色强度。"
          value={params.paperTone}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onChange={(paperTone) => patch({ paperTone })}
        />
        <VisualParamRow
          label="噪点"
          hint="颗粒/传感器噪声强度。"
          value={params.noise}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onChange={(noise) => patch({ noise })}
        />
        <VisualParamRow
          label="模糊 (σ)"
          hint="高斯模糊半径。"
          value={params.blur}
          min={0}
          max={SCAN_PARAM_LIMITS.blur.max}
          step={0.1}
          disabled={disabled}
          onChange={(blur) => patch({ blur })}
        />
        <VisualParamRow
          label="边缘阴影"
          hint="页面四边压暗，模拟扫描仪盖板阴影。"
          value={params.edgeShadow}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onChange={(edgeShadow) => patch({ edgeShadow })}
        />
        <VisualParamRow
          label="JPEG 质量"
          hint="再编码 JPEG 质量；调低更接近旧扫描的块效应。"
          value={params.jpegQuality}
          min={1}
          max={100}
          step={1}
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
            onChange={(e) => onSeedChange(e.target.value)}
            className="h-8 font-mono text-xs"
          />
        </div>
      </div>
    </div>
  );
}
