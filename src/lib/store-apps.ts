import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";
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
  wrapSpecta(spectaCommands.storeQuery(input, architecture, channel));
export const storeFavorites = () => wrapSpecta(spectaCommands.storeFavorites());
export const storeFavoriteAdd = (input: string, architecture: string) =>
  wrapSpecta(spectaCommands.storeFavoriteAdd(input, architecture));
export const storeFavoriteCheck = (f: StoreFavorite) =>
  wrapSpecta(spectaCommands.storeFavoriteCheck(f.productId, f.architecture));
export const storeFavoriteAck = (f: StoreFavorite) =>
  wrapSpecta(spectaCommands.storeFavoriteAck(f.productId, f.architecture, f.latest ?? ""));
export const storeFavoriteRemove = (f: StoreFavorite) =>
  wrapSpecta(spectaCommands.storeFavoriteRemove(f.productId, f.architecture));
