import { HelpTooltip } from "@/components/ui/tooltip";
import { labTabClass } from "@/lib/lab-navigation";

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
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-1.5">
      {options.map((option) => (
        <div key={option.value} className="flex items-center gap-0.5">
          <button
            type="button"
            aria-pressed={value === option.value}
            className={labTabClass(value === option.value)}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
          {option.help && <HelpTooltip label={option.helpLabel ?? `${option.label}说明`}>{option.help}</HelpTooltip>}
        </div>
      ))}
    </div>
  );
}
