import type { QuestionType } from "./decision-lab";

export interface CriteriaRow {
  id: string;
  name: string;
  description: string;
}
export interface CriteriaForm {
  rows: CriteriaRow[];
  yes: string;
  no: string;
}
export const newCriteriaRow = (name = "", description = ""): CriteriaRow => ({
  id: crypto.randomUUID(),
  name,
  description,
});
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Complex descriptions stay in JSON mode; never flatten or discard their structure. */
export function readCriteriaForm(type: QuestionType, text: string): CriteriaForm | null {
  const blank = { rows: [], yes: "", no: "" };
  if (!text.trim()) return { ...blank, rows: type === "noul" ? [] : [newCriteriaRow(), newCriteriaRow()] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (type === "choice" && object(value) && Object.values(value).every((v) => v === null || typeof v === "string"))
    return { ...blank, rows: Object.entries(value).map(([key, v]) => newCriteriaRow(key, (v as string) ?? "")) };
  if (type === "score" && Array.isArray(value) && value.every((v) => typeof v === "string"))
    return { ...blank, rows: value.map((v) => newCriteriaRow("", v)) };
  if (
    type === "noul" &&
    object(value) &&
    Object.entries(value).every(([k, v]) => ["true", "false"].includes(k) && typeof v === "string")
  )
    return { ...blank, yes: (value.true as string) ?? "", no: (value.false as string) ?? "" };
  return null;
}

export function writeCriteriaForm(type: QuestionType, form: CriteriaForm): string {
  if (type === "box") return "";
  if (type === "noul") {
    const criteria = { ...(form.yes ? { true: form.yes } : {}), ...(form.no ? { false: form.no } : {}) };
    return Object.keys(criteria).length ? JSON.stringify(criteria, null, 2) : "";
  }
  if (type === "score") {
    if (form.rows.length < 2 || form.rows.length > 10) throw new Error("请设置 2–10 个评分等级。");
    if (form.rows.some((r) => !r.description.trim())) throw new Error("请填写每个等级的判定说明。");
    return JSON.stringify(
      form.rows.map((r) => r.description),
      null,
      2,
    );
  }
  if (!form.rows.length || form.rows.length > 255) throw new Error("请设置 1–255 个选项。");
  const names = form.rows.map((r) => r.name);
  if (names.some((n) => !n.trim())) throw new Error("请填写每个选项的名称。");
  if (new Set(names).size !== names.length) throw new Error("选项名称不能重复。");
  return JSON.stringify(Object.fromEntries(form.rows.map((r) => [r.name, r.description || null])), null, 2);
}
