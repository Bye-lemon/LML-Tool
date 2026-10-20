import { useState } from "react";
import {
  Combobox,
  ComboboxLabel,
  ComboboxAnchor,
  ComboboxInput,
  ComboboxTrigger,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxItem,
} from "@/components/ui/combobox";
import type { TokenizerInfo } from "@/types/nlp";

export function TokenizerPicker({
  items,
  value,
  onValueChange,
  loading = false,
}: {
  items: readonly TokenizerInfo[];
  value: string;
  onValueChange: (value: string) => void;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  return (
    <Combobox
      value={value}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
      }}
      inputValue={open ? query : value}
      onInputValueChange={setQuery}
      disabled={loading || items.length === 0}
      onValueChange={(next) => {
        if (typeof next === "string" && items.some((item) => item.model === next)) onValueChange(next);
      }}
      className="flex min-w-0 flex-wrap items-center gap-3"
    >
      <ComboboxLabel>实验分词器</ComboboxLabel>
      <ComboboxAnchor className="w-full sm:w-[min(36rem,75vw)]">
        <ComboboxInput
          aria-label="实验分词器"
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) {
              event.preventDefault();
            }
          }}
          placeholder={loading ? "正在读取已缓存分词器…" : items.length ? "搜索已缓存分词器" : "暂无已缓存分词器"}
        />
        <ComboboxTrigger aria-label="展开已缓存分词器" />
      </ComboboxAnchor>
      <ComboboxContent>
        <ComboboxEmpty>没有匹配的已缓存分词器</ComboboxEmpty>
        <ComboboxGroup>
          {items.map((item) => (
            <ComboboxItem key={item.model} value={item.model} label={item.model}>
              <span className="min-w-0 break-all">
                {item.model}
                <span className="text-muted-foreground ml-2 text-xs">{item.algorithm}</span>
              </span>
            </ComboboxItem>
          ))}
        </ComboboxGroup>
      </ComboboxContent>
    </Combobox>
  );
}
