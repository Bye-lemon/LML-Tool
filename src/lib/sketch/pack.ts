/** 图标包一行五段：名称、风格、宽、高、SVG 原文；字段用制表符分隔。 */
export type SketchPackEntry = {
  name: string;
  style: string;
  width: number;
  height: number;
  svg: string;
};

const FIELDS = 5;

/**
 * 解析 Rust `materials_sketch_pack` 导出的文本包。
 *
 * SVG 原文里可能出现制表符以外的一切字符，所以前四段按制表符切，剩下的全部归 SVG。
 */
export function parseSketchPack(text: string): SketchPackEntry[] {
  const entries: SketchPackEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    const entry = parseLine(line);
    if (entry) entries.push(entry);
  }
  return entries;
}

function parseLine(line: string): SketchPackEntry | null {
  const cuts: number[] = [];
  let from = 0;
  for (let i = 1; i < FIELDS; i += 1) {
    const at = line.indexOf("\t", from);
    if (at < 0) return null;
    cuts.push(at);
    from = at + 1;
  }
  const name = line.slice(0, cuts[0]);
  const style = line.slice(cuts[0] + 1, cuts[1]);
  const width = Number(line.slice(cuts[1] + 1, cuts[2]));
  const height = Number(line.slice(cuts[2] + 1, cuts[3]));
  const svg = line.slice(cuts[3] + 1);
  if (!name || !svg || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  return { name, style, width, height, svg };
}

/** 把名称与风格写回可缓存的文本，避免重复解析 SVG。 */
export function formatSketchMeta(styles: ReadonlyMap<string, string>): string {
  let out = "";
  for (const [name, style] of styles) out += `${name}\t${style}\n`;
  return out;
}

export function parseSketchMeta(meta: string): Map<string, string> {
  const styles = new Map<string, string>();
  for (const line of meta.split("\n")) {
    if (!line) continue;
    const at = line.indexOf("\t");
    if (at <= 0) continue;
    styles.set(line.slice(0, at), line.slice(at + 1));
  }
  return styles;
}
