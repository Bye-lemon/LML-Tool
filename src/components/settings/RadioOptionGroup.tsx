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
  value: T;
  options: RadioOption<T>[];
  onChange: (value: T) => void;
  "aria-label"?: string;
}

export function RadioOptionGroup<T extends string>({
  value,
  options,
  onChange,
  "aria-label": ariaLabel,
}: RadioOptionGroupProps<T>) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} aria-label={ariaLabel} className="space-y-2">
      {options.map((opt) => {
        const selected = value === opt.value;
        return (
          <Label
            key={opt.value}
            htmlFor={`radio-${opt.value}`}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-muted/25 p-3 text-foreground transition-colors hover:bg-muted/45",
              selected && "border-primary/70 bg-primary/10 ring-1 ring-primary/25",
            )}
          >
            <RadioGroupItem value={opt.value} id={`radio-${opt.value}`} className="mt-0.5" />
            {opt.preview ? <span className="shrink-0">{opt.preview}</span> : null}
            <span className="min-w-0 flex-1">
              <span className={cn("block text-sm font-medium leading-snug", selected ? "text-foreground" : "text-foreground/90")}>
                {opt.label}
              </span>
              {opt.description ? (
                <span className="mt-0.5 block text-sm leading-relaxed text-muted-foreground">{opt.description}</span>
              ) : null}
            </span>
          </Label>
        );
      })}
    </RadioGroup>
  );
}
