import { useState } from "react";
import { Trash2 } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { StaggerList } from "@/components/layout/motion";
import { readCriteriaForm, writeCriteriaForm, newCriteriaRow, type CriteriaForm } from "@/lib/decision-criteria";
import type { DecisionQuestion, QuestionType } from "@/lib/decision-lab";

const types = [
  {
    type: "box",
    title: "目标定位",
    name: "Box",
    question: "要定位哪张图片中的哪个目标？",
    hint: "返回一个定位框。目标不存在时也会返回框；请另加是非问题判断目标是否存在。",
  },
  {
    type: "noul",
    title: "是非判断",
    name: "Noul",
    question: "要判断什么是否成立？",
    hint: "返回“是”的概率，介于 0 与 1 之间。",
  },
  {
    type: "choice",
    title: "类别选择",
    name: "Choice",
    question: "要从选项中判断什么？",
    hint: "从下方选项中选择一项，并返回各选项概率。",
  },
  {
    type: "score",
    title: "等级评分",
    name: "Score",
    question: "要评估哪个维度的程度？",
    hint: "按从低到高的等级评分，分值可落在两个等级之间。",
  },
] as const;

export function DecisionQuestionEditor({
  question: q,
  index,
  disabled,
  protocol = "systemone",
  onChange,
}: {
  question: DecisionQuestion;
  index: number;
  disabled: boolean;
  protocol?: "systemone" | "openai";
  onChange: (patch: Partial<DecisionQuestion>) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const config = types.find((t) => t.type === q.type)!;
  const form = q.criteriaForm ?? readCriteriaForm(q.type, q.criteria);
  const jsonMode = q.criteriaMode === "json" || !form;
  const prefix = `question-${index}`;
  const updateForm = (next: CriteriaForm) => {
    setError(null);
    onChange({ criteriaForm: next, criteriaMode: "form" });
  };
  function changeType(type: QuestionType) {
    const saved = q.criteriaByType?.[type] ?? { criteria: "", criteriaMode: "form" as const };
    setError(null);
    onChange({
      type,
      criteria: saved.criteria,
      criteriaForm: saved.criteriaForm,
      criteriaMode: saved.criteriaMode,
      criteriaByType: {
        ...q.criteriaByType,
        [q.type]: { criteria: q.criteria, criteriaForm: q.criteriaForm, criteriaMode: q.criteriaMode },
      },
    });
  }
  function toggleMode() {
    try {
      if (jsonMode) {
        const next = readCriteriaForm(q.type, q.criteria);
        if (!next)
          throw new Error("当前 JSON 含有结构化描述、格式错误或不匹配的类型，请继续用 JSON 编辑；原内容已保留。");
        onChange({ criteriaForm: next, criteriaMode: "form" });
      } else if (form) {
        onChange({ criteria: writeCriteriaForm(q.type, form), criteriaForm: undefined, criteriaMode: "json" });
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  function move(from: number, to: number) {
    if (!form) return;
    const rows = [...form.rows];
    [rows[from], rows[to]] = [rows[to], rows[from]];
    updateForm({ ...form, rows });
  }
  return (
    <div className="space-y-3">
      <div
        role="group"
        aria-label={`问题 ${index + 1} 类型`}
        className={`grid gap-2 ${protocol === "openai" ? "grid-cols-3" : "grid-cols-2"}`}
      >
        {types
          .filter((t) => protocol !== "openai" || t.type !== "box")
          .map((t) => (
            <Button
              key={t.type}
              variant={q.type === t.type ? "default" : "outline"}
              disabled={disabled}
              aria-pressed={q.type === t.type}
              className="h-auto min-h-9 min-w-0 flex-wrap gap-x-1.5 gap-y-0 px-2 py-1"
              onClick={() => q.type !== t.type && changeType(t.type)}
            >
              <span>{t.title}</span>
              <span className="text-xs opacity-80">
                {protocol === "openai" && t.type === "noul" ? "Predicate" : t.name}
              </span>
            </Button>
          ))}
      </div>
      <p className="text-muted-foreground text-xs">{config.hint}</p>
      <div className="space-y-1">
        <Label htmlFor={`${prefix}-instructions`}>{config.question}</Label>
        <Textarea
          rows={2}
          className="min-h-14"
          id={`${prefix}-instructions`}
          value={q.instructions}
          onChange={(e) => onChange({ instructions: e.target.value })}
        />
      </div>
      {q.type !== "box" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-medium">
              {q.type === "choice"
                ? "选项与判定说明"
                : q.type === "score"
                  ? "评分等级（从低到高）"
                  : "是 / 否的判定说明（可选）"}
            </h4>
            <Button size="sm" variant="ghost" disabled={disabled} onClick={toggleMode}>
              {jsonMode ? "使用表单" : "高级 JSON"}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
          {jsonMode ? (
            <div className="space-y-1">
              <Label htmlFor={`${prefix}-criteria`}>判定标准 · criteria（JSON）</Label>
              <Textarea
                rows={2}
                id={`${prefix}-criteria`}
                className="min-h-32 font-mono"
                value={q.criteria}
                onChange={(e) => {
                  setError(null);
                  onChange({ criteria: e.target.value, criteriaForm: undefined, criteriaMode: "json" });
                }}
              />
            </div>
          ) : (
            form &&
            (q.type === "noul" ? (
              <div className="grid gap-3 @min-[32rem]/question:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor={`${prefix}-yes`}>什么情况算“是”？</Label>
                  <Textarea
                    rows={2}
                    className="min-h-14"
                    id={`${prefix}-yes`}
                    value={form.yes}
                    onChange={(e) => updateForm({ ...form, yes: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${prefix}-no`}>什么情况算“否”？</Label>
                  <Textarea
                    rows={2}
                    className="min-h-14"
                    id={`${prefix}-no`}
                    value={form.no}
                    onChange={(e) => updateForm({ ...form, no: e.target.value })}
                  />
                </div>
              </div>
            ) : (
              <>
                <StaggerList className="space-y-2">
                  {form.rows.map((row, rowIndex) => (
                    <div key={row.id} className="bg-muted/20 space-y-2 rounded-md border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {q.type === "choice" ? (
                          <>
                            <Label htmlFor={`${prefix}-name-${rowIndex}`} className="w-24 shrink-0 text-xs">
                              选项 {rowIndex + 1} 名称
                            </Label>
                            <Input
                              id={`${prefix}-name-${rowIndex}`}
                              className="min-w-24 flex-1 font-mono"
                              value={row.name}
                              onChange={(e) =>
                                updateForm({
                                  ...form,
                                  rows: form.rows.map((r, i) => (i === rowIndex ? { ...r, name: e.target.value } : r)),
                                })
                              }
                            />
                          </>
                        ) : (
                          <span className="text-sm font-medium">等级 {rowIndex}</span>
                        )}
                        <div className="ml-auto flex shrink-0 gap-1">
                          {q.type === "score" && (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={disabled || rowIndex === 0}
                                aria-label={`上移等级 ${rowIndex}`}
                                onClick={() => move(rowIndex, rowIndex - 1)}
                              >
                                上移
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={disabled || rowIndex === form.rows.length - 1}
                                aria-label={`下移等级 ${rowIndex}`}
                                onClick={() => move(rowIndex, rowIndex + 1)}
                              >
                                下移
                              </Button>
                            </>
                          )}
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={disabled || form.rows.length <= (q.type === "score" ? 2 : 1)}
                            aria-label={`移除${q.type === "score" ? "等级" : "选项"} ${q.type === "score" ? rowIndex : rowIndex + 1}`}
                            onClick={() => updateForm({ ...form, rows: form.rows.filter((_, i) => i !== rowIndex) })}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${prefix}-description-${rowIndex}`} className="text-xs">
                          {q.type === "choice" ? `选项 ${rowIndex + 1} 说明（可选）` : `等级 ${rowIndex} 判定说明`}
                        </Label>
                        <Textarea
                          rows={3}
                          className="min-h-20 resize-y"
                          id={`${prefix}-description-${rowIndex}`}
                          value={row.description}
                          onChange={(e) =>
                            updateForm({
                              ...form,
                              rows: form.rows.map((r, i) =>
                                i === rowIndex ? { ...r, description: e.target.value } : r,
                              ),
                            })
                          }
                        />
                      </div>
                    </div>
                  ))}
                </StaggerList>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled || form.rows.length >= (q.type === "score" ? 10 : 255)}
                  onClick={() => updateForm({ ...form, rows: [...form.rows, newCriteriaRow()] })}
                >
                  {q.type === "score" ? "添加等级" : "添加选项"}
                </Button>
              </>
            ))
          )}
        </div>
      )}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-xs">高级设置 · 问题 ID 与结构化问题</summary>
        <div className="mt-3 space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`${prefix}-key`}>问题 ID</Label>
            <Input id={`${prefix}-key`} value={q.key} onChange={(e) => onChange({ key: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              disabled={disabled}
              checked={q.structuredInstructions}
              onCheckedChange={(v) => onChange({ structuredInstructions: v === true })}
            />
            问题使用 JSON 输入
          </label>
          {q.structuredInstructions && (
            <p className="text-muted-foreground text-xs">上方问题输入需为有效的 JSON 字符串、对象或数组。</p>
          )}
        </div>
      </details>
    </div>
  );
}
