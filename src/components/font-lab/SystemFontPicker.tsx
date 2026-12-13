import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import type { SystemFontInfo } from "@/lib/tauri-commands";
import type { FontSlot } from "@/lib/font-lab/types";
import { STATE_COPY } from "@/lib/state-copy";

export function SystemFontPicker({
  slot,
  fonts,
  selected,
  disabled,
  desktop,
  onSelect,
}: {
  slot: FontSlot;
  fonts: SystemFontInfo[];
  selected: string;
  disabled: boolean;
  desktop: boolean;
  onSelect: (font: SystemFontInfo) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = useMemo(
    () =>
      fonts.filter((font) =>
        `${font.name} ${font.path.split(/[\\/]/).at(-1)}`
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase()),
      ),
    [fonts, query],
  );
  const current = fonts.find((font) => (font.id ?? font.path) === selected);
  const label = slot === "cjk" ? "CJK 系统字体" : "西文系统字体";
  return (
    <div className="space-y-2">
      <label htmlFor={`system-font-${slot}`} className="text-xs font-medium">
        直接使用系统字体
      </label>
      <Input
        aria-label={`搜索${label}`}
        placeholder="搜索名称，如 微软雅黑 / Arial"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        disabled={!desktop || disabled}
        className="h-8 text-xs"
      />
      <NativeSelect
        id={`system-font-${slot}`}
        aria-label={label}
        value={selected}
        disabled={!desktop || disabled || fonts.length === 0}
        onChange={(e) => {
          const font = fonts.find((f) => (f.id ?? f.path) === e.target.value);
          if (font) onSelect(font);
        }}
        className="bg-background w-full min-w-0 rounded-md border p-2 text-xs"
        title={current?.path}
      >
        <NativeSelectOption value="">
          {desktop ? `选择已安装字体（${matches.length} 项）` : "系统字体选择仅在 Windows 桌面应用可用"}
        </NativeSelectOption>
        {current && !matches.includes(current) && (
          <NativeSelectOption value={current.id ?? current.path}>{current.name}（已选）</NativeSelectOption>
        )}
        {matches.map((font) => (
          <NativeSelectOption key={font.id ?? font.path} value={font.id ?? font.path}>
            {font.name}
            {font.scope === "user" ? " · 用户安装" : ""}
            {/\.[ot]tc$/i.test(font.path) ? " · 集合" : ""}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {desktop && query && matches.length === 0 && (
        <p className="text-muted-foreground text-xs">{STATE_COPY["no-results"].title}，试试英文家族名或文件名。</p>
      )}
    </div>
  );
}
