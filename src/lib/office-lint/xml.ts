/** Namespace-agnostic XML helpers shared by the Excel and PowerPoint parsers. */

export const NS = {
  spreadsheet: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  relationships: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  packageRelationships: "http://schemas.openxmlformats.org/package/2006/relationships",
  contentTypes: "http://schemas.openxmlformats.org/package/2006/content-types",
  presentation: "http://schemas.openxmlformats.org/presentationml/2006/main",
  drawing: "http://schemas.openxmlformats.org/drawingml/2006/main",
} as const;

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new Error("Office 文档中的 XML 已损坏。");
  return doc;
}

export function serializeXml(doc: Document): string {
  const body = new XMLSerializer().serializeToString(doc);
  return body.startsWith("<?xml") ? body : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${body}`;
}

export function elements(root: Document | Element, localName: string): Element[] {
  return Array.from(root.getElementsByTagNameNS("*", localName));
}

/** Direct children only, ignoring the namespace prefix. */
export function children(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    if (element.localName === localName) result.push(element);
  }
  return result;
}

export function firstChild(parent: Element, localName: string): Element | null {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 1 && (node as Element).localName === localName) return node as Element;
  }
  return null;
}

export function firstElement(root: Document | Element, localName: string): Element | null {
  return root.getElementsByTagNameNS("*", localName)[0] ?? null;
}

export function ensureChild(doc: Document, parent: Element, namespace: string, localName: string): Element {
  const existing = firstChild(parent, localName);
  if (existing) return existing;
  const created = doc.createElementNS(namespace, localName);
  parent.appendChild(created);
  return created;
}

/** Text of an OOXML string element, skipping phonetic runs. */
export function textOf(element: Element): string {
  const parts: string[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      parts.push(node.nodeValue ?? "");
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).localName;
    if (tag === "rPh" || tag === "phoneticPr") return;
    for (const child of Array.from(node.childNodes)) visit(child);
  };
  visit(element);
  return parts.join("");
}

/** Resolve an OPC relationship target against the part that owns it. */
export function resolvePartPath(ownerPart: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const segments = ownerPart.split("/");
  segments.pop();
  for (const segment of target.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}

/** Insert a child at the schema-correct position in an OOXML element. */
export function insertChildOrdered(parent: Element, child: Element, order: string[]): void {
  const rank = new Map(order.map((name, index) => [name, index]));
  const childRank = rank.get(child.localName) ?? order.length;
  for (const existing of Array.from(parent.children)) {
    // Unknown extension nodes (mc:AlternateContent, xr:revisionPtr, ...) are
    // transparent: treating them as "end of schema" pushes new elements such as
    // definedNames to the top of workbook.xml and makes Excel report corruption.
    const existingRank = rank.get(existing.localName);
    if (existingRank === undefined) continue;
    if (existingRank > childRank) {
      parent.insertBefore(child, existing);
      return;
    }
  }
  parent.appendChild(child);
}

export function relationshipsPath(part: string): string {
  const segments = part.split("/");
  const name = segments.pop() ?? "";
  return [...segments, "_rels", `${name}.rels`].join("/");
}
