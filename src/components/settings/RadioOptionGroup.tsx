import { cn } from "@/lib/utils";

import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

import { Label } from "@/components/ui/label";

export interface RadioOption<T extends string = string> {
  value: T;

  label: string;

  description?: string;

  preview?: React.ReactNode;
}

interface RadioOptionGroupProps<T extends string> {
  name: string;
  className?: string;

  value: T;

  options: RadioOption<T>[];

  onChange: (value: T) => void;

  "aria-label"?: string;
}

export function RadioOptionGroup<T extends string>({
  name,
  className,
  value,

  options,

  onChange,

  "aria-label": ariaLabel,
}: RadioOptionGroupProps<T>) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onChange(v as T)}
      aria-label={ariaLabel}
      className={cn("gap-2", className)}
    >
      {options.map((opt) => {
        const selected = value === opt.value;

        return (
          <Label
            key={opt.value}
            htmlFor={`${name}-${opt.value}`}
            className={cn(
              "border-border bg-muted/25 text-foreground hover:bg-muted/45 flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",

              selected && "border-primary bg-primary/10 ring-primary/20 ring-1",
            )}
          >
            <RadioGroupItem value={opt.value} id={`${name}-${opt.value}`} className="mt-0.5" />

            {opt.preview ? <span className="shrink-0">{opt.preview}</span> : null}

            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block text-sm leading-snug font-medium",
                  selected ? "text-foreground" : "text-foreground/90",
                )}
              >
                {opt.label}
              </span>

              {opt.description ? (
                <span className="text-muted-foreground mt-0.5 block text-sm leading-relaxed">{opt.description}</span>
              ) : null}
            </span>
          </Label>
        );
      })}
    </RadioGroup>
  );
}
