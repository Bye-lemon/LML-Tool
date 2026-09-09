import { invokeCommand } from "./command-error";
import { isTauriRuntime } from "./tools-constants";
async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中分析和管理本机存储。");
  return invokeCommand<T>(command, args);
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
export const getStorageReport = () => invoke<StorageReport>("storage_report");
export const previewStorageMigration = (destination: string) =>
  invoke<StorageMigrationPlan>("preview_storage_migration", { destination });
export const scheduleStorageMigration = (expected: StorageMigrationPlan) =>
  invoke<StorageMigrationState>("schedule_storage_migration", { expected });
export const cancelStorageMigration = () => invoke<void>("cancel_storage_migration");
export const previewStorageBackupCleanup = () => invoke<StorageCleanupPlan>("preview_storage_backup_cleanup");
export const cleanupStorageBackup = (expected: StorageCleanupPlan) =>
  invoke<number>("cleanup_storage_backup", { expected });
export const previewImageGenStorageOptimization = () =>
  invoke<GalleryOptimizationPlan>("preview_image_gen_storage_optimization");
export const optimizeImageGenStorage = (expected: GalleryOptimizationPlan) =>
  invoke<number>("optimize_image_gen_storage", { expected });
