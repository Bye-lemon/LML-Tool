import { HelpTooltip } from "@/components/ui/tooltip";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { toggleVariants } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";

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
    <RadioGroup
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
      aria-label={label}
      loop={false}
      className="bg-muted inline-flex min-h-10 max-w-full min-w-0 flex-wrap justify-start gap-0.5 rounded-md p-1"
    >
      {options.map((option) => (
        <div key={option.value} className="flex items-center gap-0.5">
          <RadioGroupItem
            value={option.value}
            className={cn(
              toggleVariants({ variant: "default", size: "default" }),
              "data-checked:bg-background data-checked:text-foreground text-foreground aspect-auto h-auto w-auto rounded-md border-0 px-3 py-1.5 text-sm",
            )}
            render={(partProps) => <button {...partProps}>{option.label}</button>}
          />
          {option.help && <HelpTooltip label={option.helpLabel ?? `${option.label}说明`}>{option.help}</HelpTooltip>}
        </div>
      ))}
    </RadioGroup>
  );
}
