import { parseXml, relationshipsPath, serializeXml } from "./xml";
import { writeZip, ZipArchive } from "./zip";

/** A mutable OPC package: XML parts are parsed lazily and serialized on save. */
export class OfficePackage {
  readonly zip: ZipArchive;
  private readonly xmlDocs = new Map<string, Document>();
  private readonly removedParts = new Set<string>();
  /** Only parts written through setXml are reserialized; untouched parts keep their original bytes. */
  private readonly dirtyParts = new Set<string>();
  /** Parts created by setXml that do not exist in the original archive. */
  private readonly addedParts = new Set<string>();

  constructor(zip: ZipArchive) {
    this.zip = zip;
  }

  static async open(bytes: Uint8Array): Promise<OfficePackage> {
    return new OfficePackage(await ZipArchive.read(bytes));
  }

  has(part: string): boolean {
    return !this.removedParts.has(part) && (this.zip.has(part) || this.addedParts.has(part));
  }

  parts(prefix = ""): string[] {
    const names = [...this.zip.names(), ...this.addedParts];
    return names.filter((name) => name.startsWith(prefix) && !this.removedParts.has(name));
  }

  async xml(part: string): Promise<Document> {
    const cached = this.xmlDocs.get(part);
    if (cached) return cached;
    if (!this.has(part) || !this.zip.has(part)) throw new Error(`Office 文档缺少部件：${part}`);
    const doc = parseXml(await this.zip.text(part));
    this.xmlDocs.set(part, doc);
    return doc;
  }

  async optionalXml(part: string): Promise<Document | null> {
    return this.has(part) ? this.xml(part) : null;
  }

  async text(part: string): Promise<string> {
    if (!this.zip.has(part) && this.has(part)) {
      const doc = this.xmlDocs.get(part);
      if (!doc) throw new Error(`Office 文档缺少部件：${part}`);
      return serializeXml(doc);
    }
    return this.zip.text(part);
  }

  setXml(part: string, doc: Document): void {
    if (!this.zip.has(part)) this.addedParts.add(part);
    this.xmlDocs.set(part, doc);
    this.removedParts.delete(part);
    this.dirtyParts.add(part);
  }

  /** Explicitly mark a cached part as changed when a caller mutates it in place. */
  markDirty(part: string): void {
    if (this.xmlDocs.has(part)) this.dirtyParts.add(part);
  }

  remove(part: string): void {
    this.removedParts.add(part);
    this.addedParts.delete(part);
    this.xmlDocs.delete(part);
    this.dirtyParts.delete(part);
  }

  async removeContentTypeOverride(partName: string): Promise<void> {
    const doc = await this.optionalXml("[Content_Types].xml");
    if (!doc) return;
    const target = `/${partName}`;
    let changed = false;
    for (const element of Array.from(doc.getElementsByTagName("Override"))) {
      if (element.getAttribute("PartName") === target) {
        element.parentNode?.removeChild(element);
        changed = true;
      }
    }
    if (changed) this.setXml("[Content_Types].xml", doc);
  }

  async relationships(part: string): Promise<Document | null> {
    return this.optionalXml(relationshipsPath(part));
  }

  async save(): Promise<Uint8Array> {
    const encoder = new TextEncoder();
    const entries = [];
    const names = [...this.zip.names(), ...Array.from(this.addedParts).filter((name) => !this.zip.has(name))];
    for (const name of names) {
      if (this.removedParts.has(name)) continue;
      const doc = this.dirtyParts.has(name) ? this.xmlDocs.get(name) : undefined;
      let data: Uint8Array;
      if (doc) data = encoder.encode(serializeXml(doc));
      else if (this.zip.has(name)) data = await this.zip.read(name);
      else throw new Error(`Office 文档缺少部件：${name}`);
      entries.push({ name, data });
    }
    return writeZip(entries);
  }
}
