import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { HelpTooltip } from "@/components/ui/tooltip";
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
    <RadioGroupPrimitive.Root
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
      aria-label={label}
      orientation="horizontal"
      loop={false}
      onKeyDownCapture={(event) => {
        const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!direction) return;
        const current = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="radio"]');
        if (!current) return;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
        const next = items[items.indexOf(current) + direction];
        if (next && !next.disabled) onChange(next.value as T);
      }}
      className="bg-muted inline-flex min-h-10 max-w-full min-w-0 flex-wrap justify-start gap-0 rounded-md p-1"
    >
      {options.map((option) => (
        <div key={option.value} className="flex items-center gap-0.5">
          <RadioGroupPrimitive.Item
            value={option.value}
            className={cn(
              toggleVariants({ variant: "default", size: "default" }),
              "data-[state=checked]:bg-background data-[state=checked]:text-foreground h-auto rounded-md px-3 py-1.5 text-sm",
            )}
          >
            {option.label}
          </RadioGroupPrimitive.Item>
          {option.help && <HelpTooltip label={option.helpLabel ?? `${option.label}说明`}>{option.help}</HelpTooltip>}
        </div>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
