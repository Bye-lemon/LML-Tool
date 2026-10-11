import { invokeCommand } from "./command-error";
export interface StorePackage {
  identity: string;
  version: string;
  architecture: string;
  filename: string;
  bytes: number;
  sha256: string;
  sha1?: string | null;
  updateId: string;
  revision: string;
  digest: string;
  url: string | null;
  expiresAt: string | null;
}
export interface StoreProduct {
  productId: string;
  title: string;
  checkedAt: string;
  packages: StorePackage[];
}
export interface StoreFavorite {
  productId: string;
  title: string;
  architecture: string;
  baseline: string | null;
  latest: string | null;
  checkedAt: string | null;
  error: string | null;
}
export const favoriteKey = (f: Pick<StoreFavorite, "productId" | "architecture">) => `${f.productId}:${f.architecture}`;
export function hasStoreUpdate(f: StoreFavorite) {
  if (!f.baseline || !f.latest) return false;
  const old = f.baseline.split(".").map(Number),
    next = f.latest.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    if (next[i] !== old[i]) return next[i] > old[i];
  }
  return false;
}
export type StoreChannel = "official" | "rg-adguard";
export const storeQuery = (input: string, architecture: string, channel: StoreChannel = "official") =>
  invokeCommand<StoreProduct>("store_query", { input, architecture, channel });
export const storeFavorites = () => invokeCommand<StoreFavorite[]>("store_favorites");
export const storeFavoriteAdd = (input: string, architecture: string) =>
  invokeCommand<StoreFavorite[]>("store_favorite_add", { input, architecture });
export const storeFavoriteCheck = (f: StoreFavorite) =>
  invokeCommand<StoreFavorite[]>("store_favorite_check", { productId: f.productId, architecture: f.architecture });
export const storeFavoriteAck = (f: StoreFavorite) =>
  invokeCommand<StoreFavorite[]>("store_favorite_ack", {
    productId: f.productId,
    architecture: f.architecture,
    expectedVersion: f.latest,
  });
export const storeFavoriteRemove = (f: StoreFavorite) =>
  invokeCommand<StoreFavorite[]>("store_favorite_remove", { productId: f.productId, architecture: f.architecture });
