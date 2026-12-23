import {
  Combobox,
  ComboboxAnchor,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { STATE_COPY } from "@/lib/state-copy";

interface UnifiedFontOption {
  name: string;
  installed: boolean;
}

function buildOptions(
  installedFamilies: readonly string[],
  defaults: readonly string[],
  current: string,
): UnifiedFontOption[] {
  const byKey = new Map<string, UnifiedFontOption>();
  const add = (rawName: string, installed: boolean) => {
    const name = rawName.trim();
    if (!name) return;
    const key = name.toLowerCase();
    const existing = byKey.get(key);
    if (existing) {
      if (installed && !existing.installed) {
        existing.installed = true;
        existing.name = name;
      }
      return;
    }
    byKey.set(key, { name, installed });
  };
  for (const family of installedFamilies) add(family, true);
  for (const fallback of defaults) add(fallback, false);
  add(current, false);
  return Array.from(byKey.values());
}

function displayName(option: UnifiedFontOption): string {
  return option.installed ? option.name : option.name + "（未安装）";
}

export function UnifiedFontPicker({
  label,
  value,
  installedFamilies,
  defaults,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  installedFamilies: readonly string[];
  defaults: readonly string[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const options = buildOptions(installedFamilies, defaults, value);
  const labelOf = (name: string) => {
    const key = name.trim().toLowerCase();
    const option = options.find((candidate) => candidate.name.toLowerCase() === key);
    return option ? displayName(option) : name;
  };
  return (
    <Combobox
      value={value}
      itemToLabel={labelOf}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === "string" && next) onChange(next);
      }}
      className="min-w-0"
    >
      <div className="space-y-1">
        <ComboboxLabel className="text-xs font-medium">{label}</ComboboxLabel>
        <ComboboxAnchor>
          <ComboboxInput aria-label={label} placeholder="搜索本机字体" className="h-8 pr-8 text-xs" />
          <ComboboxTrigger aria-label={"展开" + label} />
        </ComboboxAnchor>
      </div>
      <ComboboxContent>
        <ComboboxEmpty>{STATE_COPY["no-results"].title}</ComboboxEmpty>
        <ComboboxList>
          {options.map((option) => (
            <ComboboxItem key={option.name} value={option.name} label={displayName(option)}>
              {displayName(option)}
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
