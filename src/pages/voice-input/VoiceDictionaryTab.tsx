import { memo, useId, useState, type ReactNode } from "react";
import { Plus, Search, Trash2 } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/layout/EmptyState";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { HelpTooltip } from "@/components/ui/tooltip";
import { STATE_COPY } from "@/lib/state-copy";
import type { VoiceDelivery, VoiceReplacement, VoiceScene, VoiceSettings } from "@/lib/voice-input";
import { deliveries, MAX_APP_RULES, MAX_REPLACEMENTS, MAX_VOCABULARY, scenes } from "./voice-model";
import type { PatchVoiceSettings } from "./voice-model";

export interface DictionaryDraft {
  word: string;
  wordError: string;
  from: string;
  to: string;
  replacementError: string;
}

export const emptyDictionaryDraft = (): DictionaryDraft => ({
  word: "",
  wordError: "",
  from: "",
  to: "",
  replacementError: "",
});

export interface VoiceDictionaryTabProps {
  settings: VoiceSettings;
  patch: PatchVoiceSettings;
  ruleError: string;
  draft: DictionaryDraft;
  onDraftChange: (patch: Partial<DictionaryDraft>) => void;
}

const ruleIds = new WeakMap<object, number>();
let nextRuleId = 0;

function ruleKey(rule: object): number {
  let id = ruleIds.get(rule);
  if (id === undefined) {
    nextRuleId += 1;
    id = nextRuleId;
    ruleIds.set(rule, id);
  }
  return id;
}

function copyRuleKey(from: object, to: object): void {
  const id = ruleIds.get(from);
  if (id !== undefined) ruleIds.set(to, id);
}

const sceneItems = Object.entries(scenes).map(([value, label]) => ({ value, label }));
const deliveryItems = [
  { value: "__inherit__", label: "跟随全局设置" },
  ...Object.entries(deliveries).map(([value, label]) => ({ value, label })),
];
const booleanItems = [
  { value: "__inherit__", label: "跟随全局设置" },
  { value: "false", label: "禁用" },
  { value: "true", label: "启用" },
];

interface SelectItemData {
  value: string;
  label: string;
}

function DeferredSelect({
  value,
  items,
  onValueChange,
  triggerId,
  ariaLabel,
  className,
}: {
  value: string;
  items: SelectItemData[];
  onValueChange: (value: string) => void;
  triggerId?: string;
  ariaLabel: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Select value={value} items={items} open={open} onOpenChange={setOpen} onValueChange={onValueChange}>
      <SelectTrigger id={triggerId} aria-label={ariaLabel} className={className}>
        <SelectValue />
      </SelectTrigger>
      {open ? (
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      ) : null}
    </Select>
  );
}

function overrideSummary(rule: VoiceSettings["app_rules"][number]): string {
  const parts: string[] = [];
  if (rule.delivery) parts.push(`写入方式 ${deliveries[rule.delivery]}`);
  if (rule.read_context != null) parts.push(`局部上下文 ${rule.read_context ? "启用" : "禁用"}`);
  if (rule.polish != null) parts.push(`智能整理 ${rule.polish ? "启用" : "禁用"}`);
  return parts.length ? parts.join(" · ") : "跟随全局设置";
}

function LocalEmpty({ kind, action }: { kind: "empty" | "no-results"; action?: ReactNode }) {
  return (
    <EmptyState
      className="py-6"
      icon={Search}
      title={STATE_COPY[kind].title}
      description={STATE_COPY[kind].description}
      action={action}
    />
  );
}

const ReplacementRow = memo(function ReplacementRow({
  rule,
  patch,
}: {
  rule: VoiceReplacement;
  patch: PatchVoiceSettings;
}) {
  const boundaryId = useId();
  const update = (changes: Partial<VoiceReplacement>) => {
    patch((current) => ({
      ...current,
      replacements: (current.replacements ?? []).map((item) => (item === rule ? { ...item, ...changes } : item)),
    }));
  };
  const remove = () => {
    patch((current) => ({
      ...current,
      replacements: (current.replacements ?? []).filter((item) => item !== rule),
    }));
  };
  return (
    <div className="space-y-2 border-b px-3 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 text-sm break-words">
          {rule.from} → {rule.to}
        </span>
        <Button type="button" variant="ghost" size="icon" aria-label="删除替换规则" onClick={remove}>
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="替换应用范围"
          placeholder="全部应用；填进程文件名可限定范围"
          value={rule.executable ?? ""}
          onChange={(event) => update({ executable: event.target.value || null })}
          className="min-w-0 flex-1"
        />
        <div className="flex items-center gap-2">
          <label htmlFor={boundaryId} className="text-sm">
            完整词匹配
          </label>
          <Switch
            id={boundaryId}
            checked={rule.word_boundary}
            onCheckedChange={(value) => update({ word_boundary: value })}
          />
        </div>
      </div>
    </div>
  );
});

const AppRuleRow = memo(function AppRuleRow({
  rule,
  patch,
}: {
  rule: VoiceSettings["app_rules"][number];
  patch: PatchVoiceSettings;
}) {
  const [open, setOpen] = useState(false);
  const baseId = useId();
  const executableId = `${baseId}-executable`;
  const sceneId = `${baseId}-scene`;
  const deliveryId = `${baseId}-delivery`;
  const contextId = `${baseId}-context`;
  const polishId = `${baseId}-polish`;
  const update = (changes: Partial<VoiceSettings["app_rules"][number]>) => {
    patch((current) => ({
      ...current,
      app_rules: current.app_rules.map((item) => {
        if (item !== rule) return item;
        const next = { ...item, ...changes };
        copyRuleKey(item, next);
        return next;
      }),
    }));
  };
  const remove = () => {
    patch((current) => ({
      ...current,
      app_rules: current.app_rules.filter((item) => item !== rule),
    }));
  };
  return (
    <div className="flex items-start gap-2 border-b px-3 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor={executableId} className="block text-xs font-medium">
              进程文件名
            </label>
            <Input
              id={executableId}
              aria-label="规则进程文件名"
              placeholder="进程文件名"
              value={rule.executable}
              onChange={(event) => update({ executable: event.target.value })}
            />
          </div>
          <div className="w-40 space-y-1">
            <label htmlFor={sceneId} className="block text-xs font-medium">
              输入场景
            </label>
            <DeferredSelect
              value={rule.scene}
              items={sceneItems}
              triggerId={sceneId}
              ariaLabel="规则输入场景"
              onValueChange={(value) => update({ scene: value as VoiceScene })}
            />
          </div>
        </div>
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={open}
            className="h-auto w-full justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-xs font-normal"
            onClick={() => setOpen((value) => !value)}
          >
            <span className="min-w-0 break-words">覆盖项：{overrideSummary(rule)}</span>
            <span aria-hidden="true">{open ? "收起" : "展开"}</span>
          </Button>
          {open ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label htmlFor={deliveryId} className="block text-xs font-medium">
                  写入方式
                </label>
                <DeferredSelect
                  value={rule.delivery ?? "__inherit__"}
                  items={deliveryItems}
                  triggerId={deliveryId}
                  ariaLabel="规则写入方式"
                  onValueChange={(value) =>
                    update({ delivery: value === "__inherit__" ? null : (value as VoiceDelivery) })
                  }
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={contextId} className="block text-xs font-medium">
                  局部上下文
                </label>
                <DeferredSelect
                  value={rule.read_context == null ? "__inherit__" : String(rule.read_context)}
                  items={booleanItems}
                  triggerId={contextId}
                  ariaLabel="规则局部上下文"
                  onValueChange={(value) => update({ read_context: value === "__inherit__" ? null : value === "true" })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={polishId} className="block text-xs font-medium">
                  智能整理
                </label>
                <DeferredSelect
                  value={rule.polish == null ? "__inherit__" : String(rule.polish)}
                  items={booleanItems}
                  triggerId={polishId}
                  ariaLabel="规则智能整理"
                  onValueChange={(value) => update({ polish: value === "__inherit__" ? null : value === "true" })}
                />
              </div>
            </div>
          ) : null}
        </div>
        {rule.delivery && rule.delivery !== "unicode" ? (
          <p className="text-muted-foreground text-xs leading-relaxed">
            此规则会覆盖系统剪贴板并保留结果；不会自动恢复原内容。
          </p>
        ) : null}
      </div>
      <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label="删除应用规则" onClick={remove}>
        <Trash2 className="size-4" aria-hidden="true" />
      </Button>
    </div>
  );
});

export function VoiceDictionaryTab({ settings, patch, ruleError, draft, onDraftChange }: VoiceDictionaryTabProps) {
  const [vocabularyFilter, setVocabularyFilter] = useState("");
  const [replacementFilter, setReplacementFilter] = useState("");
  const [ruleFilter, setRuleFilter] = useState("");

  const replacements = settings.replacements ?? [];
  const vocabulary = settings.vocabulary;
  const vocabularyFull = vocabulary.length >= MAX_VOCABULARY;
  const replacementsFull = replacements.length >= MAX_REPLACEMENTS;
  const rulesFull = settings.app_rules.length >= MAX_APP_RULES;

  const vocabularyQuery = vocabularyFilter.trim().toLowerCase();
  const filteredVocabulary = vocabulary.filter((word) => word.toLowerCase().includes(vocabularyQuery));
  const replacementQuery = replacementFilter.trim().toLowerCase();
  const filteredReplacements = replacements
    .map((rule, index) => ({ rule, index }))
    .filter(
      ({ rule }) =>
        !replacementQuery ||
        rule.from.toLowerCase().includes(replacementQuery) ||
        rule.to.toLowerCase().includes(replacementQuery),
    );
  const ruleQuery = ruleFilter.trim().toLowerCase();
  const filteredRules = settings.app_rules
    .map((rule, index) => ({ rule, index }))
    .filter(
      ({ rule }) =>
        !ruleQuery ||
        rule.executable.toLowerCase().includes(ruleQuery) ||
        (scenes[rule.scene] ?? "").toLowerCase().includes(ruleQuery),
    );

  const addWord = () => {
    const word = draft.word.trim();
    if (!word || [...word].length > 80 || word.includes("\0")) {
      onDraftChange({ wordError: "请输入 1–80 字的术语。" });
      return;
    }
    if (vocabulary.some((value) => value.toLocaleLowerCase() === word.toLocaleLowerCase())) {
      onDraftChange({ wordError: "该术语已在词典中。" });
      return;
    }
    if (vocabularyFull) {
      onDraftChange({ wordError: "词典已达到 256 项上限。" });
      return;
    }
    patch((current) => ({ ...current, vocabulary: [...(current.vocabulary ?? []), word] }));
    onDraftChange({ word: "", wordError: "" });
  };

  const addReplacement = () => {
    const from = draft.from.trim();
    const to = draft.to.trim();
    if (
      !from ||
      !to ||
      [...from].length > 80 ||
      [...to].length > 80 ||
      [...from, ...to].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    ) {
      onDraftChange({ replacementError: "请输入 1–80 字的原词和替换词，不能包含控制字符。" });
      return;
    }
    if (
      replacementsFull ||
      replacements.some((rule) => !(rule.executable ?? "").trim() && rule.from.toLowerCase() === from.toLowerCase())
    ) {
      onDraftChange({ replacementError: "原词已存在，或已达到 256 项上限。" });
      return;
    }
    patch((current) => ({
      ...current,
      replacements: [...(current.replacements ?? []), { from, to, executable: null, word_boundary: false }],
    }));
    onDraftChange({ from: "", to: "", replacementError: "" });
  };

  return (
    <div className="space-y-4">
      <div className="responsive-panels items-stretch">
        <Card as="section" className="flex min-w-0 flex-col p-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              个人词典
              <HelpTooltip label="个人词典说明">加入需要固定写法的术语，智能整理会优先使用这些写法。</HelpTooltip>
            </h2>
            <span className="text-muted-foreground text-sm tabular-nums">
              {vocabulary.length} / {MAX_VOCABULARY}
            </span>
          </div>
          <p className="text-muted-foreground mt-1.5 text-sm">用于纠正确定的同音词；需启用智能整理。</p>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              addWord();
            }}
          >
            <Input
              aria-label="术语"
              placeholder="术语"
              value={draft.word}
              onChange={(event) => onDraftChange({ word: event.target.value, wordError: "" })}
              maxLength={80}
              className="min-w-0 flex-1"
            />
            <Button type="submit" variant="outline" disabled={vocabularyFull}>
              <Plus className="size-4" aria-hidden="true" />
              添加术语
            </Button>
          </form>
          {vocabularyFull ? (
            <p className="text-muted-foreground mt-2 text-xs">已达到 256 条上限，删除条目后才能继续添加。</p>
          ) : null}
          {draft.wordError ? (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {draft.wordError}
            </p>
          ) : null}
          <Input
            aria-label="筛选术语"
            placeholder="筛选术语"
            value={vocabularyFilter}
            onChange={(event) => setVocabularyFilter(event.target.value)}
            className="mt-3"
          />
          <div className="mt-3 min-h-0 flex-1">
            {vocabulary.length === 0 ? (
              <LocalEmpty kind="empty" />
            ) : filteredVocabulary.length === 0 ? (
              <LocalEmpty
                kind="no-results"
                action={
                  <Button type="button" size="sm" variant="outline" onClick={() => setVocabularyFilter("")}>
                    清除筛选
                  </Button>
                }
              />
            ) : (
              <ScrollArea
                className="focus-windows h-72 rounded-md border focus-visible:outline-2"
                role="region"
                aria-label="个人词典条目"
                tabIndex={0}
              >
                {filteredVocabulary.map((word) => (
                  <div
                    key={word}
                    className="flex items-center justify-between gap-3 border-b px-3 py-2 last:border-b-0"
                  >
                    <span className="min-w-0 text-sm break-words">{word}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`删除术语 ${word}`}
                      onClick={() =>
                        patch((current) => ({
                          ...current,
                          vocabulary: (current.vocabulary ?? []).filter((value) => value !== word),
                        }))
                      }
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </ScrollArea>
            )}
          </div>
        </Card>

        <Card as="section" className="flex min-w-0 flex-col p-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              词语替换
              <HelpTooltip label="完整词匹配边界说明">
                按字母、数字和下划线判断边界，不会对连续汉字分词；英文忽略大小写。
              </HelpTooltip>
            </h2>
            <span className="text-muted-foreground text-sm tabular-nums">
              {replacements.length} / {MAX_REPLACEMENTS}
            </span>
          </div>
          <p className="text-muted-foreground mt-1.5 text-sm">关闭智能整理时仍生效；长词优先，结果不再二次匹配。</p>
          <form
            className="mt-3 flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              addReplacement();
            }}
          >
            <Input
              aria-label="替换原词"
              placeholder="原词"
              value={draft.from}
              onChange={(event) => onDraftChange({ from: event.target.value, replacementError: "" })}
              maxLength={80}
              className="min-w-0 flex-1"
            />
            <Input
              aria-label="替换目标词"
              placeholder="替换词"
              value={draft.to}
              onChange={(event) => onDraftChange({ to: event.target.value, replacementError: "" })}
              maxLength={80}
              className="min-w-0 flex-1"
            />
            <Button type="submit" variant="outline" disabled={replacementsFull}>
              添加替换
            </Button>
          </form>
          {replacementsFull ? (
            <p className="text-muted-foreground mt-2 text-xs">已达到 256 条上限，删除规则后才能继续添加。</p>
          ) : null}
          {draft.replacementError ? (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {draft.replacementError}
            </p>
          ) : null}
          <Input
            aria-label="筛选原词或替换词"
            placeholder="筛选原词或替换词"
            value={replacementFilter}
            onChange={(event) => setReplacementFilter(event.target.value)}
            className="mt-3"
          />
          <div className="mt-3 min-h-0 flex-1">
            {replacements.length === 0 ? (
              <LocalEmpty kind="empty" />
            ) : filteredReplacements.length === 0 ? (
              <LocalEmpty
                kind="no-results"
                action={
                  <Button type="button" size="sm" variant="outline" onClick={() => setReplacementFilter("")}>
                    清除筛选
                  </Button>
                }
              />
            ) : (
              <ScrollArea
                className="focus-windows h-72 rounded-md border focus-visible:outline-2"
                role="region"
                aria-label="词语替换条目"
                tabIndex={0}
              >
                {filteredReplacements.map(({ rule, index }) => (
                  <ReplacementRow key={index} rule={rule} patch={patch} />
                ))}
              </ScrollArea>
            )}
          </div>
        </Card>
      </div>

      <Card as="section" className="min-w-0 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                应用规则
                <HelpTooltip label="应用规则说明">
                  按进程文件名覆盖输入场景与写入行为；同名的规则只保留一条。
                </HelpTooltip>
              </h2>
              <span className="text-muted-foreground text-sm tabular-nums">
                {settings.app_rules.length} / {MAX_APP_RULES}
              </span>
            </div>
            <p className="text-muted-foreground mt-1 text-sm">按进程文件名覆盖输入场景；未匹配的应用按普通文本处理。</p>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={rulesFull}
            onClick={() =>
              patch((current) => ({
                ...current,
                app_rules: [...current.app_rules, { executable: "", scene: "plain" }],
              }))
            }
          >
            <Plus className="size-4" aria-hidden="true" />
            添加规则
          </Button>
        </div>
        {rulesFull ? (
          <p className="text-muted-foreground mt-2 text-xs">已达到 128 条上限，删除规则后才能继续添加。</p>
        ) : null}
        {ruleError ? (
          <p role="alert" className="text-destructive mt-2 text-sm">
            {ruleError}
          </p>
        ) : null}
        <Input
          aria-label="筛选进程文件名或场景"
          placeholder="筛选进程文件名或场景"
          value={ruleFilter}
          onChange={(event) => setRuleFilter(event.target.value)}
          className="mt-3"
        />
        <div className="mt-3">
          {settings.app_rules.length === 0 ? (
            <LocalEmpty
              kind="empty"
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    patch((current) => ({
                      ...current,
                      app_rules: [...current.app_rules, { executable: "", scene: "plain" }],
                    }))
                  }
                >
                  <Plus className="size-4" aria-hidden="true" />
                  添加规则
                </Button>
              }
            />
          ) : filteredRules.length === 0 ? (
            <LocalEmpty
              kind="no-results"
              action={
                <Button type="button" size="sm" variant="outline" onClick={() => setRuleFilter("")}>
                  清除筛选
                </Button>
              }
            />
          ) : (
            <ScrollArea
              className="focus-windows h-80 rounded-md border focus-visible:outline-2"
              role="region"
              aria-label="应用规则条目"
              tabIndex={0}
            >
              {filteredRules.map(({ rule }) => (
                <AppRuleRow key={ruleKey(rule)} rule={rule} patch={patch} />
              ))}
            </ScrollArea>
          )}
        </div>
      </Card>
    </div>
  );
}
