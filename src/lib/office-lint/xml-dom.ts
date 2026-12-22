/**
 * Minimal namespace-aware XML DOM used by the office-lint parsers.
 *
 * It runs in both the page and Web Workers: no browser DOM or XML parser is required.
 * Only the members used by the lint engine, rules and tests are implemented.
 */

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

export const XML_PARSE_ERROR = "Office 文档中的 XML 已损坏。";

export interface XmlAttribute {
  name: string;
  prefix: string | null;
  localName: string;
  namespaceURI: string | null;
  value: string;
}

type XmlParent = XmlDocument | XmlElement;

function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]+);/g, (whole, code: string) => {
    if (code[0] === "#") {
      const value = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(value)) return whole;
      try {
        return String.fromCodePoint(value);
      } catch {
        return whole;
      }
    }
    if (code === "amp") return "&";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "quot") return '"';
    if (code === "apos") return "'";
    return whole;
  });
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;");
}

function splitQualifiedName(name: string): { prefix: string | null; localName: string } {
  const index = name.indexOf(":");
  if (index < 0) return { prefix: null, localName: name };
  return { prefix: name.slice(0, index), localName: name.slice(index + 1) };
}

export class XmlText {
  readonly nodeType = 3;
  parentNode: XmlParent | null = null;
  ownerDocument: XmlDocument | null;
  data: string;

  constructor(data: string, ownerDocument: XmlDocument | null = null) {
    this.data = data;
    this.ownerDocument = ownerDocument;
  }

  get nodeValue(): string {
    return this.data;
  }

  set nodeValue(value: string | null) {
    this.data = value ?? "";
  }

  get textContent(): string {
    return this.data;
  }

  set textContent(value: string | null) {
    this.data = value ?? "";
  }

  get nextSibling(): XmlNode | null {
    return siblingOf(this, 1);
  }

  get previousSibling(): XmlNode | null {
    return siblingOf(this, -1);
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  cloneNode(_deep = false): XmlText {
    return new XmlText(this.data, this.ownerDocument);
  }
}

export type XmlNode = XmlElement | XmlText;

function siblingOf(node: XmlNode, direction: 1 | -1): XmlNode | null {
  const parent = node.parentNode;
  if (!parent) return null;
  const siblings = parent.childNodes;
  const index = siblings.indexOf(node as never);
  if (index < 0) return null;
  return (siblings[index + direction] as XmlNode | undefined) ?? null;
}

export class XmlElement {
  readonly nodeType = 1;
  parentNode: XmlParent | null = null;
  ownerDocument: XmlDocument | null;
  readonly prefix: string | null;
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly tagName: string;
  readonly nodeName: string;
  private readonly attributes: XmlAttribute[];
  private nodes: XmlNode[] = [];

  constructor(
    namespaceURI: string | null,
    qualifiedName: string,
    ownerDocument: XmlDocument | null = null,
    attributes: XmlAttribute[] = [],
  ) {
    this.namespaceURI = namespaceURI;
    const { prefix, localName } = splitQualifiedName(qualifiedName);
    this.prefix = prefix;
    this.localName = localName;
    this.tagName = qualifiedName;
    this.nodeName = qualifiedName;
    this.ownerDocument = ownerDocument;
    this.attributes = attributes;
  }

  get childNodes(): XmlNode[] {
    return this.nodes;
  }

  /** Element children only, mirroring the DOM `children` collection for the code that indexes it. */
  get children(): XmlElement[] {
    return this.nodes.filter((node): node is XmlElement => node instanceof XmlElement);
  }

  get firstChild(): XmlNode | null {
    return this.nodes[0] ?? null;
  }

  get lastChild(): XmlNode | null {
    return this.nodes[this.nodes.length - 1] ?? null;
  }

  get firstElementChild(): XmlElement | null {
    return this.children[0] ?? null;
  }

  get nextSibling(): XmlNode | null {
    return siblingOf(this, 1);
  }

  get previousSibling(): XmlNode | null {
    return siblingOf(this, -1);
  }

  get textContent(): string {
    let result = "";
    const visit = (node: XmlNode) => {
      if (node instanceof XmlText) {
        result += node.data;
        return;
      }
      for (const child of node.nodes) visit(child);
    };
    for (const child of this.nodes) visit(child);
    return result;
  }

  set textContent(value: string | null) {
    for (const child of this.nodes) child.parentNode = null;
    this.nodes = [];
    if (value) this.appendChild(new XmlText(value, this.ownerDocument));
  }

  get nodeValue(): string | null {
    return null;
  }

  get attributesNamed(): XmlAttribute[] {
    return this.attributes;
  }

  private findAttribute(name: string): XmlAttribute | undefined {
    return this.attributes.find((attribute) => attribute.name === name);
  }

  getAttribute(name: string): string | null {
    return this.findAttribute(name)?.value ?? null;
  }

  getAttributeNS(namespaceURI: string | null, localName: string): string | null {
    const target = namespaceURI ?? null;
    const attribute = this.attributes.find(
      (candidate) => candidate.namespaceURI === target && candidate.localName === localName,
    );
    return attribute?.value ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.findAttribute(name) !== undefined;
  }

  hasAttributeNS(namespaceURI: string | null, localName: string): boolean {
    const target = namespaceURI ?? null;
    return this.attributes.some((candidate) => candidate.namespaceURI === target && candidate.localName === localName);
  }

  setAttribute(name: string, value: string): void {
    const existing = this.findAttribute(name);
    if (existing) {
      existing.value = value;
      return;
    }
    const { prefix, localName } = splitQualifiedName(name);
    this.attributes.push({
      name,
      prefix,
      localName,
      namespaceURI: prefix === "xmlns" || name === "xmlns" ? XMLNS_NAMESPACE : null,
      value,
    });
  }

  setAttributeNS(namespaceURI: string | null, qualifiedName: string, value: string): void {
    const target = namespaceURI ?? null;
    const { prefix, localName } = splitQualifiedName(qualifiedName);
    const existing = this.attributes.find(
      (candidate) => candidate.namespaceURI === target && candidate.localName === localName,
    );
    if (existing) {
      existing.value = value;
      return;
    }
    this.attributes.push({ name: qualifiedName, prefix, localName, namespaceURI: target, value });
  }

  removeAttribute(name: string): void {
    const index = this.attributes.findIndex((attribute) => attribute.name === name);
    if (index >= 0) this.attributes.splice(index, 1);
  }

  appendChild<T extends XmlNode>(child: T): T {
    return this.insertBefore(child, null);
  }

  insertBefore<T extends XmlNode>(child: T, reference: XmlNode | null): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = reference ? this.nodes.indexOf(reference) : -1;
    if (reference && index < 0) throw new Error("XML 节点不属于当前父节点。");
    if (index < 0) this.nodes.push(child);
    else this.nodes.splice(index, 0, child);
    child.parentNode = this;
    this.adopt(child);
    return child;
  }

  removeChild<T extends XmlNode>(child: T): T {
    const index = this.nodes.indexOf(child);
    if (index < 0) throw new Error("XML 节点不属于当前父节点。");
    this.nodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  replaceChild<T extends XmlNode>(next: T, previous: XmlNode): T {
    const index = this.nodes.indexOf(previous);
    if (index < 0) throw new Error("XML 节点不属于当前父节点。");
    if (next.parentNode) next.parentNode.removeChild(next);
    this.nodes[index] = next;
    next.parentNode = this;
    previous.parentNode = null;
    this.adopt(next);
    return previous as T;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  cloneNode(deep = false): XmlElement {
    const clone = new XmlElement(
      this.namespaceURI,
      this.tagName,
      this.ownerDocument,
      this.attributes.map((attribute) => ({ ...attribute })),
    );
    if (deep) {
      for (const child of this.nodes) clone.appendChild(child.cloneNode(true));
    }
    return clone;
  }

  getElementsByTagNameNS(namespaceURI: string, localName: string): XmlElement[] {
    const result: XmlElement[] = [];
    const visit = (element: XmlElement) => {
      if (
        (namespaceURI === "*" || element.namespaceURI === namespaceURI) &&
        (localName === "*" || element.localName === localName)
      ) {
        result.push(element);
      }
      for (const child of element.nodes) {
        if (child instanceof XmlElement) visit(child);
      }
    };
    for (const child of this.nodes) {
      if (child instanceof XmlElement) visit(child);
    }
    return result;
  }

  getElementsByTagName(name: string): XmlElement[] {
    const result: XmlElement[] = [];
    const match = (element: XmlElement) => (name === "*" ? true : element.tagName === name);
    const visit = (element: XmlElement) => {
      if (match(element)) result.push(element);
      for (const child of element.nodes) {
        if (child instanceof XmlElement) visit(child);
      }
    };
    for (const child of this.nodes) {
      if (child instanceof XmlElement) visit(child);
    }
    return result;
  }

  compareDocumentPosition(other: XmlNode): number {
    if (other === this) return 0;
    const thisRoot = rootOf(this);
    if (thisRoot !== rootOf(other)) return 1;
    const order: XmlNode[] = [];
    collectNodes(thisRoot, order);
    const thisIndex = order.indexOf(this);
    const otherIndex = order.indexOf(other);
    if (thisIndex < 0 || otherIndex < 0) return 1;
    if (thisIndex < otherIndex) {
      return isAncestorOf(this, other) ? 4 | 16 : 4;
    }
    return isAncestorOf(other, this) ? 2 | 8 : 2;
  }

  private adopt(node: XmlNode): void {
    if (node.ownerDocument === this.ownerDocument) return;
    const owner = this.ownerDocument;
    const visit = (current: XmlNode) => {
      current.ownerDocument = owner;
      if (current instanceof XmlElement) {
        for (const child of current.nodes) visit(child);
      }
    };
    visit(node);
  }
}

export class XmlDocument {
  readonly nodeType = 9;
  readonly nodeName = "#document";
  documentElement: XmlElement | null = null;
  ownerDocument: XmlDocument | null = null;
  parentNode: null = null;
  private readonly nodes: XmlNode[] = [];

  get childNodes(): XmlNode[] {
    return this.nodes;
  }

  get firstChild(): XmlNode | null {
    return this.nodes[0] ?? null;
  }

  get textContent(): string {
    return this.documentElement?.textContent ?? "";
  }

  appendChild<T extends XmlNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    this.nodes.push(child);
    child.parentNode = this;
    if (child instanceof XmlElement) {
      child.ownerDocument = this;
      if (!this.documentElement) this.documentElement = child;
    }
    return child;
  }

  removeChild<T extends XmlNode>(child: T): T {
    const index = this.nodes.indexOf(child);
    if (index < 0) throw new Error("XML 节点不属于当前父节点。");
    this.nodes.splice(index, 1);
    child.parentNode = null;
    if (child === this.documentElement) this.documentElement = null;
    return child;
  }

  createElementNS(namespaceURI: string | null, qualifiedName: string): XmlElement {
    return new XmlElement(namespaceURI, qualifiedName, this);
  }

  createElement(qualifiedName: string): XmlElement {
    return new XmlElement(null, qualifiedName, this);
  }

  createTextNode(data: string): XmlText {
    return new XmlText(data, this);
  }

  getElementsByTagNameNS(namespaceURI: string, localName: string): XmlElement[] {
    const result: XmlElement[] = [];
    const root = this.documentElement;
    if (!root) return result;
    const matches = (element: XmlElement) =>
      (namespaceURI === "*" || element.namespaceURI === namespaceURI) &&
      (localName === "*" || element.localName === localName);
    const visit = (element: XmlElement) => {
      if (matches(element)) result.push(element);
      for (const child of element.childNodes) {
        if (child instanceof XmlElement) visit(child);
      }
    };
    visit(root);
    return result;
  }

  getElementsByTagName(name: string): XmlElement[] {
    const result: XmlElement[] = [];
    const root = this.documentElement;
    if (!root) return result;
    const visit = (element: XmlElement) => {
      if (name === "*" || element.tagName === name) result.push(element);
      for (const child of element.childNodes) {
        if (child instanceof XmlElement) visit(child);
      }
    };
    visit(root);
    return result;
  }
}

function rootOf(node: XmlNode): XmlNode | XmlDocument {
  let current: XmlNode | XmlDocument = node;
  while (current.parentNode) current = current.parentNode;
  return current;
}

function collectNodes(node: XmlNode | XmlDocument, result: XmlNode[]): void {
  if (node instanceof XmlDocument) {
    for (const child of node.childNodes) collectNodes(child, result);
    return;
  }
  result.push(node);
  if (node instanceof XmlElement) {
    for (const child of node.childNodes) collectNodes(child, result);
  }
}

function isAncestorOf(ancestor: XmlNode | XmlDocument, node: XmlNode): boolean {
  let current = node.parentNode;
  while (current) {
    if (current === ancestor) return true;
    current = current.parentNode;
  }
  return false;
}

class XmlParser {
  private position = 0;
  private readonly document = new XmlDocument();
  private source: string;

  constructor(text: string) {
    this.source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  parse(): XmlDocument {
    this.skipMisc();
    if (this.current() !== "<") throw new Error(XML_PARSE_ERROR);
    const scope = new Map<string, string>([["xml", XML_NAMESPACE]]);
    const root = this.parseElement(scope);
    this.document.appendChild(root);
    this.skipMisc();
    if (this.position < this.source.length) throw new Error(XML_PARSE_ERROR);
    return this.document;
  }

  private current(): string {
    return this.source[this.position] ?? "";
  }

  private startsWith(value: string): boolean {
    return this.source.startsWith(value, this.position);
  }

  private skipWhitespace(): void {
    while (this.position < this.source.length && /\s/.test(this.source[this.position])) this.position += 1;
  }

  private skipUntil(marker: string): void {
    const index = this.source.indexOf(marker, this.position);
    if (index < 0) throw new Error(XML_PARSE_ERROR);
    this.position = index + marker.length;
  }

  private skipDeclaration(): void {
    const end = this.source.indexOf("?>", this.position);
    if (end < 0) throw new Error(XML_PARSE_ERROR);
    this.position = end + 2;
  }

  private skipDoctype(): void {
    let depth = 0;
    let quote = "";
    while (this.position < this.source.length) {
      const char = this.source[this.position];
      this.position += 1;
      if (quote) {
        if (char === quote) quote = "";
        continue;
      }
      if (char === '"' || char === "'") quote = char;
      else if (char === "[") depth += 1;
      else if (char === "]") depth -= 1;
      else if (char === ">" && depth <= 0) return;
    }
    throw new Error(XML_PARSE_ERROR);
  }

  private skipMisc(): void {
    for (;;) {
      this.skipWhitespace();
      if (this.startsWith("<!--")) {
        this.skipUntil("-->");
      } else if (this.startsWith("<?")) {
        this.skipDeclaration();
      } else if (this.startsWith("<!DOCTYPE")) {
        this.skipDoctype();
      } else {
        return;
      }
    }
  }

  private readName(): string {
    const start = this.position;
    while (this.position < this.source.length) {
      const char = this.source[this.position];
      if (/[\s=/>]/.test(char)) break;
      this.position += 1;
    }
    if (this.position === start) throw new Error(XML_PARSE_ERROR);
    return this.source.slice(start, this.position);
  }

  private parseAttributes(): XmlAttribute[] {
    const attributes: XmlAttribute[] = [];
    for (;;) {
      this.skipWhitespace();
      const char = this.current();
      if (!char) throw new Error(XML_PARSE_ERROR);
      if (char === ">" || (char === "/" && this.source[this.position + 1] === ">")) return attributes;
      const name = this.readName();
      this.skipWhitespace();
      if (this.current() !== "=") throw new Error(XML_PARSE_ERROR);
      this.position += 1;
      this.skipWhitespace();
      const quote = this.current();
      if (quote !== '"' && quote !== "'") throw new Error(XML_PARSE_ERROR);
      this.position += 1;
      const end = this.source.indexOf(quote, this.position);
      if (end < 0) throw new Error(XML_PARSE_ERROR);
      const raw = this.source.slice(this.position, end);
      this.position = end + 1;
      const { prefix, localName } = splitQualifiedName(name);
      attributes.push({ name, prefix, localName, namespaceURI: null, value: decodeEntities(raw) });
    }
  }

  private resolveScope(parent: Map<string, string>, attributes: XmlAttribute[]): Map<string, string> {
    let scope: Map<string, string> | null = null;
    const ensure = () => {
      if (!scope) scope = new Map(parent);
      return scope;
    };
    for (const attribute of attributes) {
      if (attribute.name === "xmlns") {
        const target = ensure();
        if (attribute.value) target.set("", attribute.value);
        else target.delete("");
      } else if (attribute.prefix === "xmlns") {
        ensure().set(attribute.localName, attribute.value);
      }
    }
    return scope ?? parent;
  }

  private parseElement(parentScope: Map<string, string>): XmlElement {
    if (this.current() !== "<") throw new Error(XML_PARSE_ERROR);
    this.position += 1;
    const qualifiedName = this.readName();
    const attributes = this.parseAttributes();
    const scope = this.resolveScope(parentScope, attributes);
    for (const attribute of attributes) {
      if (attribute.name === "xmlns" || attribute.prefix === "xmlns") {
        attribute.namespaceURI = XMLNS_NAMESPACE;
        attribute.localName = attribute.name === "xmlns" ? "xmlns" : attribute.localName;
      } else if (attribute.prefix === "xml") {
        attribute.namespaceURI = XML_NAMESPACE;
      } else if (attribute.prefix) {
        attribute.namespaceURI = scope.get(attribute.prefix) ?? null;
      }
    }
    const { prefix } = splitQualifiedName(qualifiedName);
    const namespaceURI =
      prefix !== null
        ? (scope.get(prefix) ?? null)
        : scope.get("") !== undefined && scope.get("") !== ""
          ? (scope.get("") as string)
          : null;
    const element = new XmlElement(namespaceURI, qualifiedName, this.document, attributes);
    let selfClosing = false;
    this.skipWhitespace();
    if (this.startsWith("/>")) {
      selfClosing = true;
      this.position += 2;
    } else if (this.current() === ">") {
      this.position += 1;
    } else {
      throw new Error(XML_PARSE_ERROR);
    }
    if (selfClosing) return element;

    for (;;) {
      if (this.position >= this.source.length) throw new Error(XML_PARSE_ERROR);
      if (this.startsWith("</")) {
        this.position += 2;
        const closing = this.readName();
        this.skipWhitespace();
        if (this.current() !== ">") throw new Error(XML_PARSE_ERROR);
        this.position += 1;
        if (closing !== qualifiedName) throw new Error(XML_PARSE_ERROR);
        return element;
      }
      if (this.startsWith("<!--")) {
        this.skipUntil("-->");
      } else if (this.startsWith("<![CDATA[")) {
        this.position += "<![CDATA[".length;
        const end = this.source.indexOf("]]>", this.position);
        if (end < 0) throw new Error(XML_PARSE_ERROR);
        const data = this.source.slice(this.position, end);
        this.position = end + 3;
        if (data) element.appendChild(new XmlText(data, this.document));
      } else if (this.startsWith("<?")) {
        this.skipDeclaration();
      } else if (this.current() === "<") {
        element.appendChild(this.parseElement(scope));
      } else {
        const end = this.source.indexOf("<", this.position);
        if (end < 0) throw new Error(XML_PARSE_ERROR);
        const raw = this.source.slice(this.position, end);
        this.position = end;
        if (raw) element.appendChild(new XmlText(decodeEntities(raw), this.document));
      }
    }
  }
}

export function parseXmlText(text: string): XmlDocument {
  return new XmlParser(text).parse();
}

function collectNamespaces(element: XmlElement, inherited: Map<string, string>): Map<string, string> {
  let scope: Map<string, string> | null = null;
  for (const attribute of element.attributesNamed) {
    if (attribute.name === "xmlns") {
      if (!scope) scope = new Map(inherited);
      if (attribute.value) scope.set("", attribute.value);
      else scope.delete("");
    } else if (attribute.prefix === "xmlns") {
      if (!scope) scope = new Map(inherited);
      scope.set(attribute.localName, attribute.value);
    }
  }
  return scope ?? inherited;
}

function serializeElement(element: XmlElement, inheritedScope: Map<string, string>): string {
  const scope = collectNamespaces(element, inheritedScope);
  const additions: string[] = [];
  let serializedScope = scope;

  const declare = (prefix: string | null, namespaceURI: string | null) => {
    if (prefix) {
      if (!namespaceURI || scope.get(prefix) === namespaceURI) return;
      if (serializedScope === scope) serializedScope = new Map(scope);
      serializedScope.set(prefix, namespaceURI);
      additions.push(" xmlns:" + prefix + '="' + escapeAttribute(namespaceURI) + '"');
    } else {
      if (!namespaceURI) {
        if (!scope.get("")) return;
        if (serializedScope === scope) serializedScope = new Map(scope);
        serializedScope.delete("");
        additions.push(' xmlns=""');
        return;
      }
      if ((scope.get("") ?? null) === namespaceURI) return;
      if (serializedScope === scope) serializedScope = new Map(scope);
      serializedScope.set("", namespaceURI);
      additions.push(' xmlns="' + escapeAttribute(namespaceURI) + '"');
    }
  };

  if (element.prefix) declare(element.prefix, element.namespaceURI);
  else declare(null, element.namespaceURI);

  for (const attribute of element.attributesNamed) {
    if (attribute.name === "xmlns" || attribute.prefix === "xmlns") continue;
    if (attribute.prefix && attribute.namespaceURI) declare(attribute.prefix, attribute.namespaceURI);
  }

  let result = "<" + element.tagName;
  for (const attribute of element.attributesNamed) {
    result += " " + attribute.name + '="' + escapeAttribute(attribute.value) + '"';
  }
  result += additions;
  const children = element.childNodes;
  if (children.length === 0) return result + "/>";
  result += ">";
  for (const child of children) {
    if (child instanceof XmlText) result += escapeText(child.data);
    else result += serializeElement(child, serializedScope);
  }
  result += "</" + element.tagName + ">";
  return result;
}

export function serializeXmlDocument(doc: XmlDocument): string {
  const root = doc.documentElement;
  if (!root) throw new Error(XML_PARSE_ERROR);
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + serializeElement(root, new Map());
}
