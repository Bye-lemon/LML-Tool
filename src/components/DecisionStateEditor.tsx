import { useRef, useState } from "react";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { HelpTooltip } from "@/components/ui/tooltip";
import { buildStateFields, newStateField, readStateFields, type DecisionStateField } from "@/lib/decision-state";
import type { DecisionDraft } from "@/lib/decision-lab";

type StateMode = "fields" | "text" | "json";
export function DecisionStateEditor({
  draft,
  disabled,
  onChange,
}: {
  draft: DecisionDraft;
  disabled: boolean;
  onChange: (patch: Partial<DecisionDraft>) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const container = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const fields = draft.stateFields;
  const mode: StateMode = fields ? "fields" : draft.structuredState ? "json" : "text";
  function changeMode(next: StateMode) {
    if (next === mode) return;
    try {
      if (next === "fields") {
        const rows = !draft.state.trim()
          ? [newStateField()]
          : draft.structuredState
            ? readStateFields(draft.state)
            : [newStateField("text", draft.state)];
        onChange({ stateFields: rows });
      } else if (fields) {
        const state = fields.every((field) => !field.name.trim() && field.value === "")
          ? ""
          : JSON.stringify(buildStateFields(fields), null, 2);
        onChange({ state, stateFields: undefined, structuredState: next === "json" });
      } else if (next === "json") {
        onChange({ state: JSON.stringify(draft.state), structuredState: true });
      } else {
        const value: unknown = draft.state.trim() ? JSON.parse(draft.state) : "";
        onChange({ state: typeof value === "string" ? value : draft.state, structuredState: false });
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  function edit(id: string, patch: Partial<DecisionStateField>) {
    setError(null);
    onChange({ stateFields: fields?.map((field) => (field.id === id ? { ...field, ...patch } : field)) });
  }
  function addField() {
    const field = newStateField();
    onChange({ stateFields: [...(fields ?? []), field] });
    setError(null);
    requestAnimationFrame(() =>
      container.current?.querySelector<HTMLInputElement>(`[id="state-name-${field.id}"]`)?.focus(),
    );
  }
  function removeField(id: string, index: number) {
    const remaining = fields?.filter((field) => field.id !== id) ?? [];
    onChange({ stateFields: remaining });
    setError(null);
    const target = remaining[Math.min(index, remaining.length - 1)];
    requestAnimationFrame(() => {
      if (target) container.current?.querySelector<HTMLInputElement>(`[id="state-name-${target.id}"]`)?.focus();
      else addButton.current?.focus();
    });
  }
  return (
    <section
      ref={container}
      className="space-y-3"
      aria-label={`上下文 · ${draft.protocol === "openai" ? "input" : "state"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">
            上下文{" "}
            <span className="text-muted-foreground font-mono font-normal">
              {draft.protocol === "openai" ? "input" : "state"}
            </span>
          </h2>
          <HelpTooltip label="上下文字段说明">
            上下文由本次所有问题共用。
            {draft.protocol === "openai" ? "字段与 JSON 对象转换为 JSON 文本发送。" : "字段名对应 state 对象的键。"}
            文本值按原文发送；JSON 值可填写数字、布尔值、null、对象或数组。
          </HelpTooltip>
        </div>
        <Select value={mode} disabled={disabled} onValueChange={(value) => changeMode(value as StateMode)}>
          <SelectTrigger className="w-32" aria-label="上下文输入方式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fields">按字段填写</SelectItem>
            <SelectItem value="text">纯文本</SelectItem>
            <SelectItem value="json">JSON</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {fields ? (
        <>
          <div className="space-y-2">
            {fields.map((field, index) => (
              <div key={field.id} className="bg-muted/20 space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor={`state-name-${field.id}`} className="shrink-0 text-xs">
                    字段名 <span className="sr-only">{index + 1}</span>
                  </Label>
                  <Input
                    id={`state-name-${field.id}`}
                    className="min-w-24 flex-1 font-mono"
                    value={field.name}
                    disabled={disabled}
                    onChange={(e) => edit(field.id, { name: e.target.value })}
                  />
                  <Select
                    value={field.format}
                    disabled={disabled}
                    onValueChange={(value) => edit(field.id, { format: value as DecisionStateField["format"] })}
                  >
                    <SelectTrigger className="w-24" aria-label={`字段 ${index + 1} 值类型`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="text">文本</SelectItem>
                      <SelectItem value="json">JSON</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={disabled}
                    aria-label={`移除字段 ${index + 1}`}
                    onClick={() => removeField(field.id, index)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                <Label htmlFor={`state-value-${field.id}`} className="sr-only">
                  字段 {index + 1} 值
                </Label>
                <Textarea
                  id={`state-value-${field.id}`}
                  rows={3}
                  className={`min-h-20 resize-y ${field.format === "json" ? "font-mono" : ""}`}
                  value={field.value}
                  disabled={disabled}
                  onChange={(e) => edit(field.id, { value: e.target.value })}
                />
              </div>
            ))}
          </div>
          <Button ref={addButton} size="sm" variant="outline" disabled={disabled} onClick={addField}>
            <Plus className="size-4" />
            添加上下文字段
          </Button>
        </>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="decision-state">状态 · state</Label>
          <Textarea
            id="decision-state"
            className={`min-h-32 resize-y ${draft.structuredState ? "font-mono" : ""}`}
            value={draft.state}
            disabled={disabled}
            onChange={(e) => {
              setError(null);
              onChange({ state: e.target.value });
            }}
          />
          {draft.structuredState && (
            <p className="text-muted-foreground text-xs">根节点须为 JSON 字符串、对象或数组。</p>
          )}
        </div>
      )}
    </section>
  );
}
