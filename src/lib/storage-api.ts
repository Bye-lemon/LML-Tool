import { isTauriRuntime } from "./tools-constants";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";
function spectaCall<T>(run: () => Promise<T>): Promise<T> {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中分析和管理本机存储。");
  return wrapSpecta(run());
}

export interface StorageGroup {
  id: string;
  label: string;
  bytes: number;
  files: number;
}
export interface StorageRoot {
  id: string;
  label: string;
  path: string;
  physical_path: string;
  bytes: number;
  files: number;
  groups: StorageGroup[];
  largest: { path: string; bytes: number }[];
  warnings: string[];
  linked: boolean;
}
export interface StorageMigrationPlan {
  logical_path: string;
  source: string;
  destination: string;
  bytes: number;
  file_count: number;
  files: string[];
  available_bytes: number;
  revision: string;
}
export interface StorageMigrationState {
  id: string;
  phase: string;
  plan: StorageMigrationPlan;
  staging: string;
  backup: string;
  retained_paths: string[];
  message: string;
}
export interface StorageReport {
  roots: StorageRoot[];
  total_bytes: number;
  migration: StorageMigrationState | null;
  warnings: string[];
}
export interface StorageCleanupPlan {
  paths: string[];
  files: number;
  bytes: number;
  revision: string;
}
export interface GalleryOptimizationPlan {
  path: string;
  database_bytes: number;
  thumbnail_count: number;
  thumbnail_bytes: number;
  unused_page_bytes: number;
  revision: string;
}
export const getStorageReport = () => spectaCall(() => spectaCommands.storageReport());
export const previewStorageMigration = (destination: string) =>
  spectaCall(() => spectaCommands.previewStorageMigration(destination));
export const scheduleStorageMigration = (expected: StorageMigrationPlan) =>
  spectaCall(() => spectaCommands.scheduleStorageMigration(expected));
export const cancelStorageMigration = () => spectaCall(() => spectaCommands.cancelStorageMigration());
export const previewStorageBackupCleanup = () => spectaCall(() => spectaCommands.previewStorageBackupCleanup());
export const cleanupStorageBackup = (expected: StorageCleanupPlan) =>
  spectaCall(() => spectaCommands.cleanupStorageBackup(expected));
export const previewImageGenStorageOptimization = () =>
  spectaCall(() => spectaCommands.previewImageGenStorageOptimization());
export const optimizeImageGenStorage = (expected: GalleryOptimizationPlan) =>
  spectaCall(() => spectaCommands.optimizeImageGenStorage(expected));
