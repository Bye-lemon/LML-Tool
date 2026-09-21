import { VisualParamRow } from "./VisualParamRow";

type NumericKey<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T];
export type NumericField<T> = readonly [
  key: NumericKey<T>,
  label: string,
  min: number,
  max: number,
  hint: string,
  step?: number,
];

/** Render numeric object fields with a partial update that preserves other pending edits. */
export function NumericFields<T extends object>({
  value,
  onPatch,
  fields,
}: {
  value: T;
  onPatch: (patch: Partial<T>) => void;
  fields: readonly NumericField<T>[];
}) {
  return fields.map(([key, label, min, max, hint, step]) => (
    <VisualParamRow
      key={String(key)}
      label={label}
      hint={hint}
      value={value[key] as number}
      min={min}
      max={max}
      step={step}
      onChange={(next) => onPatch({ [key]: next } as Partial<T>)}
    />
  ));
}
