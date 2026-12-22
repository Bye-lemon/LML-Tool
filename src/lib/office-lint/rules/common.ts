import type { OfficePackage } from "../package";
import type { FixAction, RuleFinding } from "../types";
import { elements, firstElement, textOf } from "../xml";

/** Text nodes (\<t\>) that carry visible content, skipping phonetic runs. */
export function textElements(root: Document | Element): Element[] {
  return elements(root, "t").filter((element) => !hasAncestor(element, "rPh"));
}

export function transformTextElements(root: Document | Element, transform: (value: string) => string): number {
  let changed = 0;
  for (const element of textElements(root)) {
    const before = element.textContent ?? "";
    const after = transform(before);
    if (after !== before) {
      element.textContent = after;
      changed += 1;
    }
  }
  return changed;
}

function hasAncestor(element: Element, localName: string): boolean {
  let current: Node | null = element.parentNode;
  while (current) {
    if (current.nodeType === 1 && (current as Element).localName === localName) return true;
    current = current.parentNode;
  }
  return false;
}

export function collectText(root: Document | Element, limit = 4000): string {
  const parts: string[] = [];
  let total = 0;
  for (const element of textElements(root)) {
    const value = element.textContent ?? "";
    if (!value) continue;
    parts.push(value);
    total += value.length;
    if (parts.length >= limit || total > 200_000) break;
  }
  return parts.join("\n");
}

export async function packageContains(pkg: OfficePackage, parts: string[], pattern: RegExp): Promise<boolean> {
  for (const part of parts) {
    if (!pkg.has(part)) continue;
    if (pattern.test(await pkg.text(part))) return true;
  }
  return false;
}

const CORE_FIELDS = ["creator", "lastModifiedBy"];
const APP_FIELDS = ["Company", "Manager"];
const FIELD_LABELS: Record<string, string> = {
  creator: "作者",
  lastModifiedBy: "最后修改者",
  Company: "公司",
  Manager: "经理",
};

/** Document properties that can leak authorship or client information. */
export async function metadataFindings(pkg: OfficePackage): Promise<RuleFinding[]> {
  const leaks: string[] = [];
  const core = await pkg.optionalXml("docProps/core.xml");
  if (core) {
    for (const field of CORE_FIELDS) {
      const value = firstElement(core, field)?.textContent?.trim();
      if (value) leaks.push(FIELD_LABELS[field] + " " + value);
    }
  }
  const app = await pkg.optionalXml("docProps/app.xml");
  if (app) {
    for (const field of APP_FIELDS) {
      const value = firstElement(app, field)?.textContent?.trim();
      if (value) leaks.push(FIELD_LABELS[field] + " " + value);
    }
  }
  if (leaks.length === 0) return [];
  return [
    {
      severity: "warning",
      message: "文档属性中包含可识别的作者或公司信息：" + leaks.join("；"),
    },
  ];
}

export async function clearMetadata(pkg: OfficePackage): Promise<FixAction[]> {
  const changes: FixAction[] = [];
  const core = await pkg.optionalXml("docProps/core.xml");
  if (core) {
    let changed = false;
    for (const field of CORE_FIELDS) {
      const element = firstElement(core, field);
      if (element?.textContent) {
        element.textContent = "";
        changed = true;
      }
    }
    if (changed) {
      pkg.setXml("docProps/core.xml", core);
      changes.push({ message: "清空文档属性中的作者与最后修改者" });
    }
  }
  const app = await pkg.optionalXml("docProps/app.xml");
  if (app) {
    let changed = false;
    for (const field of APP_FIELDS) {
      const element = firstElement(app, field);
      if (element?.textContent) {
        element.textContent = "";
        changed = true;
      }
    }
    if (changed) {
      pkg.setXml("docProps/app.xml", app);
      changes.push({ message: "清空文档属性中的公司与经理信息" });
    }
  }
  return changes;
}

/** Confidentiality markings shared by Word/Excel/PowerPoint headers and PDF text. */
export const CONFIDENTIAL_MARK_PATTERN = /(社外秘|社内秘|機密|机密|内部资料|内部資料|Confidential|CONFIDENTIAL)/;

/** True when any header/footer/slide text carries a confidentiality marking. */
export async function hasConfidentialMark(pkg: OfficePackage, parts: string[]): Promise<boolean> {
  for (const part of parts) {
    if (!pkg.has(part)) continue;
    const text = await pkg.text(part);
    if (CONFIDENTIAL_MARK_PATTERN.test(text)) return true;
  }
  return false;
}

export function sheetText(sheetDoc: Document): string {
  const headerFooter = firstElement(sheetDoc, "headerFooter");
  if (!headerFooter) return "";
  return elements(headerFooter, "oddHeader")
    .concat(elements(headerFooter, "oddFooter"))
    .concat(elements(headerFooter, "evenHeader"))
    .concat(elements(headerFooter, "evenFooter"))
    .map((element) => textOf(element))
    .join(" ");
}

export function compactList(values: string[], limit = 6): string {
  const unique = Array.from(new Set(values.filter(Boolean)));
  if (unique.length <= limit) return unique.join("、");
  return unique.slice(0, limit).join("、") + " 等 " + unique.length + " 项";
}
