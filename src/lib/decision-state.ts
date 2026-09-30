export interface DecisionStateField {
  id: string;
  name: string;
  value: string;
  format: "text" | "json";
}

export const newStateField = (
  name = "",
  value = "",
  format: DecisionStateField["format"] = "text",
): DecisionStateField => ({
  id: crypto.randomUUID(),
  name,
  value,
  format,
});

export function buildStateFields(fields: DecisionStateField[]): Record<string, unknown> {
  if (!fields.length) throw new Error("请添加至少一个上下文字段。");
  const entries: [string, unknown][] = [];
  const names = new Set<string>();
  for (const [index, field] of fields.entries()) {
    const name = field.name.trim();
    if (!name) throw new Error(`上下文字段 ${index + 1} 的字段名必填。`);
    if (names.has(name)) throw new Error(`上下文字段名不能重复：${name}。`);
    names.add(name);
    let value: unknown = field.value;
    if (field.format === "json") {
      try {
        value = JSON.parse(field.value);
      } catch {
        throw new Error(`上下文字段 ${name} 的值不是有效的 JSON。`);
      }
    }
    entries.push([name, value]);
  }
  return Object.fromEntries(entries);
}

/** Only object roots can become named fields; strings and arrays stay in the raw editor. */
export function readStateFields(text: string): DecisionStateField[] {
  let state: unknown;
  try {
    state = JSON.parse(text);
  } catch {
    throw new Error("状态不是有效的 JSON；原内容已保留。");
  }
  if (!state || typeof state !== "object" || Array.isArray(state))
    throw new Error("只有 JSON 对象能转换为字段；字符串和数组请继续使用原输入方式。");
  return Object.entries(state).map(([name, value]) =>
    newStateField(
      name,
      typeof value === "string" ? value : JSON.stringify(value, null, 2),
      typeof value === "string" ? "text" : "json",
    ),
  );
}
