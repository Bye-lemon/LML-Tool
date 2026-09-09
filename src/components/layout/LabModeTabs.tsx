import { HelpTooltip } from "@/components/ui/tooltip";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export function LabModeTabs<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; help?: string; helpLabel?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
      aria-label={label}
      className="min-w-0 gap-1.5"
    >
      {options.map((option) => (
        <div key={option.value} className="flex items-center gap-0.5">
          <ToggleGroupItem value={option.value} className="h-auto rounded-md px-3 py-1.5 text-sm">
            {option.label}
          </ToggleGroupItem>
          {option.help && <HelpTooltip label={option.helpLabel ?? `${option.label}说明`}>{option.help}</HelpTooltip>}
        </div>
      ))}
    </ToggleGroup>
  );
}
