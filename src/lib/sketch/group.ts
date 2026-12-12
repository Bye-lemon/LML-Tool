import { glyphKey, representativeName } from "./glyph";
import type { SketchMatch, SketchStyleFilter } from "./types";

/** Worker 里保存的单个集合视图：只暴露分组需要的字段。 */
export type SketchCatalogView = {
  styles: ReadonlyMap<string, string>;
  glyphs: ReadonlyMap<string, readonly string[]>;
};

/**
 * 把逐尺寸的匹配结果收敛成逐字形的卡片。
 *
 * 索引里是一个个具体尺寸（fluent 的 camera-16-regular 与 camera-48-filled 是两条），
 * 手绘命中时会连着命中同一图形的多个尺寸；这里按字形取最高分，并把整组名称带上。
 */
export function groupMatches(
  hits: readonly { id: string; score: number }[],
  catalogs: ReadonlyMap<string, SketchCatalogView>,
  style: SketchStyleFilter,
  limit: number,
): SketchMatch[] {
  const best = new Map<string, SketchMatch>();
  for (const hit of hits) {
    const at = hit.id.indexOf(":");
    if (at <= 0) continue;
    const collection = hit.id.slice(0, at);
    const catalog = catalogs.get(collection);
    if (!catalog) continue;
    const name = hit.id.slice(at + 1);
    const hitStyle = catalog.styles.get(name) ?? "outline";
    if (style !== "all" && hitStyle !== style) continue;
    const glyph = glyphKey(name);
    const key = `${collection}:${glyph}`;
    const existing = best.get(key);
    if (existing) {
      if (hit.score > existing.score) {
        existing.score = hit.score;
        existing.style = hitStyle;
      }
      continue;
    }
    const names = catalog.glyphs.get(glyph) ?? [name];
    best.set(key, {
      key,
      collection,
      name: representativeName(names),
      style: hitStyle,
      score: hit.score,
      variants: [...names],
    });
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
