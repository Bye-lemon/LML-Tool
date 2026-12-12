const SIZE_SUFFIX = /-(?:12|16|20|24|28|32|40|48)-(?:regular|filled|light|color)$/i;
const WEIGHT_SUFFIX = /-(?:regular|filled|solid|outline|outline-1|twotone)$/i;
const TRAILING_SIZE = /-(?:12|16|20|24|28|32|40|48)$/i;

/**
 * 同一图形的不同尺寸与权重复原成同一个字形键。
 *
 * Fluent 把 `camera` 拆成 camera-16-regular … camera-48-filled 共 6–12 项，
 * 它们在视觉上几乎相同；合并后一张卡代表一个字形，尺寸进详情选。
 */
export function glyphKey(name: string): string {
  return name.replace(SIZE_SUFFIX, "").replace(WEIGHT_SUFFIX, "").replace(TRAILING_SIZE, "");
}

/**
 * 代表名称：优先 24 号常规体（多数图标库的基准画布），否则取名称最短的一个。
 */
export function representativeName(names: readonly string[]): string {
  let best = names[0] ?? "";
  let bestRank = Number.POSITIVE_INFINITY;
  for (const name of names) {
    const rank =
      (name.includes("-24-") ? 0 : 2) +
      (name.includes("filled") || name.includes("solid") ? 1 : 0) +
      name.length / 1000;
    if (rank < bestRank) {
      bestRank = rank;
      best = name;
    }
  }
  return best;
}
