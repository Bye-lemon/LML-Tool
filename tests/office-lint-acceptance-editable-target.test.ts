import { describe, expect, it } from "vitest";
import { isEditableTarget } from "@/lib/editable-target";

function element(tag: string, attributes: Record<string, string> = {}): HTMLElement {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

describe("AC-18 isEditableTarget", () => {
  it("AC-18 input、textarea、select 均视为编辑目标", () => {
    expect(isEditableTarget(document.createElement("input"))).toBe(true);
    expect(isEditableTarget(document.createElement("textarea"))).toBe(true);
    expect(isEditableTarget(document.createElement("select"))).toBe(true);
  });

  it("AC-18 contenteditable 及其后代视为编辑目标", () => {
    const editable = element("div", { contenteditable: "true" });
    expect(isEditableTarget(editable)).toBe(true);

    const child = document.createElement("span");
    editable.appendChild(child);
    expect(isEditableTarget(child)).toBe(true);
  });

  it("AC-18 contenteditable 属性值大小写不敏感", () => {
    const mixedCase = element("div", { contenteditable: "True" });
    expect(isEditableTarget(mixedCase)).toBe(true);

    const upperCase = element("div", { contenteditable: "TRUE" });
    expect(isEditableTarget(upperCase)).toBe(true);

    const child = document.createElement("span");
    mixedCase.appendChild(child);
    expect(isEditableTarget(child)).toBe(true);
  });

  it("AC-18 普通元素与文本节点不作为编辑目标", () => {
    expect(isEditableTarget(document.createElement("div"))).toBe(false);
    expect(isEditableTarget(document.createTextNode("text"))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
