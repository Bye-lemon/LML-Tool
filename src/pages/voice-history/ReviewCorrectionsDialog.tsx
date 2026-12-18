import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { VoiceCorrectionSuggestion, VoiceHistoryEntry, VoiceSettings } from "@/lib/voice-input";
import {
  applyLearnedCorrections,
  checkLearnedRule,
  MAX_REPLACEMENTS,
  MAX_VOCABULARY,
  vocabularyCandidates,
} from "./learning";

/** 审阅从差异生成的候选替换规则；只有点击确认按钮才会把合并后的设置交给调用方保存。 */
export function ReviewCorrectionsDialog({
  entry,
  suggestions,
  settings,
  onClose,
  onConfirm,
}: {
  entry: VoiceHistoryEntry;
  suggestions: VoiceCorrectionSuggestion[];
  settings: VoiceSettings;
  onClose: () => void;
  onConfirm: (next: VoiceSettings, addedRules: number, addedVocabulary: number) => Promise<void>;
}) {
  const app = entry.executable.trim();
  const currentScope = app || null;
  const [scope, setScope] = useState<"all" | "current">(currentScope ? "current" : "all");
  const [selected, setSelected] = useState<boolean[]>(() =>
    suggestions.map(
      (suggestion) => checkLearnedRule(settings.replacements ?? [], suggestion, currentScope).status === "available",
    ),
  );
  const terms = vocabularyCandidates(settings, suggestions);
  const [vocabSelected, setVocabSelected] = useState<boolean[]>(() => terms.map(() => false));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const executable = scope === "current" && currentScope ? currentScope : null;
  const existing = settings.replacements ?? [];
  const rulesFull = existing.length >= MAX_REPLACEMENTS;
  const vocabularyFull = settings.vocabulary.length >= MAX_VOCABULARY;
  const chosenSuggestions = suggestions.filter(
    (suggestion, index) =>
      selected[index] === true && checkLearnedRule(existing, suggestion, executable).status === "available",
  );
  const chosenVocabulary = vocabularyFull ? [] : terms.filter((_, index) => vocabSelected[index] === true);
  const canConfirm = !saving && ((chosenSuggestions.length > 0 && !rulesFull) || chosenVocabulary.length > 0);

  const confirm = async () => {
    if (!canConfirm) return;
    setSaving(true);
    setError("");
    try {
      const result = applyLearnedCorrections(settings, {
        suggestions: rulesFull ? [] : chosenSuggestions,
        executable,
        vocabulary: chosenVocabulary,
      });
      if (result.addedRules === 0 && result.addedVocabulary === 0) {
        setError("没有可新增的规则或术语，请调整勾选。");
        setSaving(false);
        return;
      }
      await onConfirm(result.next, result.addedRules, result.addedVocabulary);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      busy={saving}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>记住这次修正</DialogTitle>
          <DialogDescription>
            下面只列出从本次差异生成的候选。确认后才会把勾选内容保存到本机设置，未确认时不会修改任何规则；不上传，也不进行在线训练。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error && (
            <p role="alert" className="text-destructive rounded-md border border-current/20 p-3 text-sm">
              {error}
            </p>
          )}
          <section aria-label="候选替换规则" className="space-y-2">
            <h3 className="text-sm font-semibold">修正预览（原文 → 修正）</h3>
            <ul className="space-y-2">
              {suggestions.map((suggestion, index) => {
                const status = checkLearnedRule(existing, suggestion, executable);
                const disabled = saving || rulesFull || status.status !== "available";
                const note =
                  status.status === "duplicate"
                    ? `已有同范围的规则「${status.existing?.from} → ${status.existing?.to}」，不会重复添加或覆盖；如需调整请到个人词典。`
                    : status.status === "covered"
                      ? `全部应用已有规则「${status.existing?.from} → ${status.existing?.to}」，无需重复添加。`
                      : rulesFull
                        ? `替换规则已达 ${MAX_REPLACEMENTS} 项上限，请先在个人词典删除部分规则。`
                        : suggestion.word_boundary
                          ? "英文词按完整词匹配，不会替换单词内部的片段。"
                          : "";
                return (
                  <li key={`${suggestion.from}-${index}`} className="rounded-md border p-3">
                    <label className="flex items-start gap-3">
                      <Checkbox
                        aria-label={`选择规则 ${suggestion.from} 改为 ${suggestion.to}`}
                        checked={selected[index] === true && status.status === "available"}
                        disabled={disabled}
                        onCheckedChange={(value) =>
                          setSelected((previous) =>
                            previous.map((item, itemIndex) => (itemIndex === index ? value === true : item)),
                          )
                        }
                      />
                      <span className="min-w-0 space-y-1">
                        <span className="flex flex-wrap items-center gap-2 text-sm break-words">
                          <span className="bg-muted rounded px-1.5 py-0.5">{suggestion.from}</span>
                          <span aria-hidden="true">→</span>
                          <span className="sr-only">修正为</span>
                          <span className="bg-primary/10 text-primary rounded px-1.5 py-0.5">{suggestion.to}</span>
                        </span>
                        {note && <span className="text-muted-foreground block text-xs leading-relaxed">{note}</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
          <section aria-label="作用范围" className="space-y-2">
            <h3 className="text-sm font-semibold">作用范围</h3>
            <RadioGroup
              aria-label="规则作用范围"
              value={scope}
              disabled={saving}
              onValueChange={(value) => setScope(value === "current" ? "current" : "all")}
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem id="voice-learn-scope-all" value="all" disabled={saving} />
                <Label htmlFor="voice-learn-scope-all">全部应用</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem id="voice-learn-scope-current" value="current" disabled={saving || !currentScope} />
                <Label
                  htmlFor="voice-learn-scope-current"
                  className={currentScope ? undefined : "text-muted-foreground"}
                >
                  {currentScope ? `当前应用（${currentScope}）` : "当前应用（未记录来源应用）"}
                </Label>
              </div>
            </RadioGroup>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {executable
                ? `仅在 ${executable} 中听写时应用这条规则；选择「全部应用」则对所有应用生效。`
                : "规则将对所有应用生效；未记录来源应用时只能选择全部应用。"}
            </p>
          </section>
          {terms.length > 0 && (
            <fieldset className="space-y-2 rounded-md border p-3">
              <legend className="px-1 text-sm font-semibold">同时加入个人词典（可选）</legend>
              <p className="text-muted-foreground text-xs leading-relaxed">
                这些是建议加入词典的短术语，用于智能整理；默认不勾选，只有勾选并确认后才会写入词典。
              </p>
              {terms.map((term, index) => (
                <label key={term} className="flex items-start gap-2 text-sm">
                  <Checkbox
                    aria-label={`同时把「${term}」加入个人词典`}
                    checked={vocabSelected[index] === true && !vocabularyFull}
                    disabled={saving || vocabularyFull}
                    onCheckedChange={(value) =>
                      setVocabSelected((previous) =>
                        previous.map((item, itemIndex) => (itemIndex === index ? value === true : item)),
                      )
                    }
                  />
                  <span>
                    把「{term}」加入个人词典
                    {vocabularyFull && (
                      <span className="text-muted-foreground">（词典已达 {MAX_VOCABULARY} 项上限）</span>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <p className="text-muted-foreground text-xs leading-relaxed">
            替换规则会在后续听写写入前生效，并可在「个人词典」中随时修改或删除。
          </p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button type="button" disabled={!canConfirm} onClick={() => void confirm()}>
            {saving ? "保存中…" : "确认保存规则"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
