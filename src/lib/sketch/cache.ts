const DB_NAME = "lml-sketch-index";
const STORE = "indexes";

export type CachedSketchIndex = { index: ArrayBuffer; meta: string };

type Record_ = { key: string; index: ArrayBuffer; meta: string; savedAt: number };

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, 1);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return open().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) {
          resolve(null);
          return;
        }
        let request: IDBRequest<T>;
        let transaction: IDBTransaction;
        try {
          transaction = db.transaction(STORE, mode);
          request = work(transaction.objectStore(STORE));
        } catch {
          db.close();
          resolve(null);
          return;
        }
        transaction.oncomplete = () => {
          db.close();
          resolve(request.result);
        };
        transaction.onerror = () => {
          db.close();
          resolve(null);
        };
        transaction.onabort = () => {
          db.close();
          resolve(null);
        };
      }),
  );
}

/** 缓存按 `集合@版本` 存，图标库更新后自然失效。 */
export async function readSketchIndex(key: string): Promise<CachedSketchIndex | null> {
  const record = await run<Record_>("readonly", (store) => store.get(key));
  if (!record || !(record.index instanceof ArrayBuffer) || typeof record.meta !== "string") return null;
  return { index: record.index, meta: record.meta };
}

export async function writeSketchIndex(key: string, value: CachedSketchIndex): Promise<void> {
  const record: Record_ = { key, index: value.index, meta: value.meta, savedAt: Date.now() };
  await run("readwrite", (store) => store.put(record));
}

/** 同一集合只保留当前版本，其余版本随图标库更新丢弃。 */
export async function dropStaleSketchIndexes(collection: string, keep: string): Promise<void> {
  const prefix = `${collection}@`;
  const keys = await run<IDBValidKey[]>("readonly", (store) => store.getAllKeys());
  if (!keys) return;
  const stale = keys.filter((key) => typeof key === "string" && key.startsWith(prefix) && key !== keep);
  if (!stale.length) return;
  await run("readwrite", (store) => {
    for (const key of stale) store.delete(key);
    return store.count();
  });
}
