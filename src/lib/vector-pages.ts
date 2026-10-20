import { invokeCommand as invoke } from "@/lib/command-error";
import type { VectorCollection, VectorDataset, VectorRow } from "@/lib/nlp-vector-lab";

type VectorPage = { collection: VectorCollection; rows: VectorRow[]; nextOffset: number | null; snapshot: string };

export function listVectorCollections() {
  return invoke<VectorCollection[]>("nlp_vector_list");
}
export function removeVectorCollection(id: string, expectedCount: number) {
  return invoke<void>("nlp_vector_remove", { id, expectedCount });
}
/** Bound each IPC payload and stop requesting chunks when the view changes. */
export async function readVectorPages(id: string, signal: AbortSignal): Promise<VectorDataset> {
  let offset = 0;
  let snapshot: string | null = null;
  let collection: VectorCollection | undefined;
  const rows: VectorRow[] = [];
  for (;;) {
    signal.throwIfAborted();
    const page: VectorPage = await invoke<VectorPage>("nlp_vector_page", { id, offset, snapshot });
    signal.throwIfAborted();
    if (
      !page ||
      !page.collection ||
      page.collection.id !== id ||
      !Number.isSafeInteger(page.collection.count) ||
      page.collection.count < 0 ||
      page.collection.count > 5000 ||
      !Array.isArray(page.rows) ||
      page.rows.length > 64 ||
      typeof page.snapshot !== "string" ||
      !page.snapshot ||
      (snapshot !== null && snapshot !== page.snapshot)
    ) {
      throw new Error("向量分页响应无效或数据已变化，请重新加载。");
    }
    collection ??= page.collection;
    if (JSON.stringify(collection) !== JSON.stringify(page.collection)) throw new Error("向量库已变化，请重新加载。");
    snapshot = page.snapshot;
    rows.push(...page.rows);
    if (rows.length > collection.count) throw new Error("向量库记录数量校验失败。");
    if (page.nextOffset === null) {
      if (rows.length !== collection.count) throw new Error("向量分页内容不完整，请重新加载。");
      return { collection, rows };
    }
    if (page.rows.length === 0 || page.nextOffset !== rows.length || page.nextOffset <= offset)
      throw new Error("向量分页游标无效。");
    offset = page.nextOffset;
  }
}
