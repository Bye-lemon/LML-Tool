import type { Dispatch, SetStateAction } from "react";

export type VisualResourceKind = "image" | "binary-mask" | "alpha-mask";
export interface VisualAsset {
  id: string;
  label: string;
  kind: VisualResourceKind;
  image: ImageData;
  parentIds: string[];
  sourceTool: string;
  createdAt: number;
  params?: unknown;
}
export interface VisualResource {
  id: string;
  label: string;
  kind: VisualResourceKind;
  image?: ImageData | null;
  preview?: ImageData | null;
  thumbnailUrl?: string;
  /** A captured recipe for existing results, independent of the current draft. */
  params?: unknown;
  parents?: VisualResource[];
  prepare?: (signal: AbortSignal) => Promise<ImageData | null>;
}
export interface VisualInput {
  id: string;
  label: string;
  accept: readonly VisualResourceKind[];
  receive: (asset: VisualAsset) => void | Promise<void>;
}
export interface VisualWorkbench {
  toolId: string;
  inputs: VisualInput[];
  resources: VisualResource[];
  params?: unknown;
}
export interface VisualTransfer {
  id: string;
  assetId: string;
  sourceTool: string;
  targetTool: string;
  slot: string;
  status: "pending" | "receiving" | "received" | "failed";
  error?: string;
  time: number;
}

const values = new Map<string, unknown>();
const workbenches = new Map<string, () => VisualWorkbench>();
const assets = new Map<string, VisualAsset>();
let imageIds = new WeakMap<ImageData, string>();
const transfers: VisualTransfer[] = [];
const pending = new Map<string, VisualTransfer>();
const listeners = new Set<() => void>();
const valueListeners = new Map<string, Set<() => void>>();
let revision = 0;
let serial = 0;
// This is a session workspace, not an unbounded bitmap history or persistent project file.
export const VISUAL_ASSET_BUDGET = 512 * 1024 * 1024;
function emit() {
  revision++;
  listeners.forEach((listener) => listener());
}
export function subscribeVisualWorkspace(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** Parameter changes only wake subscribers to that parameter. */
export function subscribeVisualValue(tool: string, key: string, listener: () => void) {
  const id = `${tool}:${key}`;
  let subscriptions = valueListeners.get(id);
  if (!subscriptions) {
    subscriptions = new Set();
    valueListeners.set(id, subscriptions);
  }
  subscriptions.add(listener);
  return () => {
    subscriptions.delete(listener);
    if (!subscriptions.size) valueListeners.delete(id);
  };
}
export function getVisualRevision() {
  return revision;
}
export function getVisualValue<T>(tool: string, key: string, initial: T): T {
  const id = `${tool}:${key}`;
  if (!values.has(id)) values.set(id, initial);
  return values.get(id) as T;
}
export function visualValueSetter<T>(tool: string, key: string, initial: T): Dispatch<SetStateAction<T>> {
  return (value) => {
    const before = getVisualValue(tool, key, initial);
    const next = typeof value === "function" ? (value as (previous: T) => T)(before) : value;
    if (Object.is(before, next)) return;
    values.set(`${tool}:${key}`, next);
    valueListeners.get(`${tool}:${key}`)?.forEach((listener) => listener());
    emit();
  };
}
export function registerVisualWorkbench(tool: string, getter: () => VisualWorkbench) {
  workbenches.set(tool, getter);
  emit();
  return () => {
    if (workbenches.get(tool) === getter) {
      workbenches.delete(tool);
      emit();
    }
  };
}
export function getVisualWorkbench(tool: string) {
  return workbenches.get(tool)?.();
}
export function refreshVisualWorkbench() {
  emit();
}
export function listVisualAssets() {
  return Array.from(assets.values()).reverse();
}
export function getVisualAsset(id: string) {
  return assets.get(id);
}
export function getVisualTransfers() {
  return [...transfers].reverse();
}
export function getPendingVisualTransfer(tool: string) {
  return pending.get(tool);
}
export function visualAssetForImage(image: ImageData) {
  const id = imageIds.get(image);
  return id ? assets.get(id) : undefined;
}
export function registerVisualAsset(
  image: ImageData,
  details: Omit<VisualAsset, "id" | "image" | "createdAt">,
): VisualAsset {
  const existing = visualAssetForImage(image);
  if (existing && existing.kind === details.kind) return existing;
  if (!image.width || !image.height || image.data.length !== image.width * image.height * 4) {
    throw new Error("图像尺寸或像素数据无效");
  }
  const bytes = Array.from(assets.values()).reduce((total, asset) => total + asset.image.data.byteLength, 0);
  if (bytes + image.data.byteLength > VISUAL_ASSET_BUDGET) {
    throw new Error("本次会话的共享图像已达到 512 MB。请先保存所需结果，重新打开应用后继续。");
  }
  // Copy once at the workspace boundary: a producer cannot mutate a received asset later.
  const storedImage = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
  const asset: VisualAsset = {
    ...details,
    parentIds: [...details.parentIds],
    params: details.params === undefined ? undefined : structuredClone(details.params),
    id: `visual-${++serial}`,
    image: storedImage,
    createdAt: Date.now(),
  };
  assets.set(asset.id, asset);
  imageIds.set(image, asset.id);
  imageIds.set(storedImage, asset.id);
  emit();
  return asset;
}
export async function materializeVisualResource(tool: string, resourceId: string, signal: AbortSignal) {
  const workbench = getVisualWorkbench(tool);
  const resource = workbench?.resources.find((item) => item.id === resourceId);
  if (!workbench || !resource) throw new Error("当前资源已改变，请重新选择");
  signal.throwIfAborted();
  const image = resource.prepare ? await resource.prepare(signal) : resource.image;
  signal.throwIfAborted();
  if (!image) throw new Error("当前结果尚未就绪，请检查图像与参数");
  // Capture input ancestry even when the first shared resource is a derived result.
  const isInput = (id: string) => ["source", "a", "b", "haystack", "needle"].includes(id) || /^input-\d+$/.test(id);
  const parents =
    resource.parents ??
    (isInput(resource.id)
      ? []
      : workbench.resources.filter((item) => isInput(item.id) && (item.image || item.prepare)));
  const parentIds: string[] = [];
  for (const parent of parents) {
    const pixels = parent.image ?? (await parent.prepare?.(signal));
    signal.throwIfAborted();
    if (pixels)
      parentIds.push(
        registerVisualAsset(pixels, {
          label: parent.label,
          kind: parent.kind,
          parentIds: [],
          sourceTool: tool,
        }).id,
      );
  }
  // A no-op result can alias its source; preserve the derived recipe instead of returning its parent.
  const existing = visualAssetForImage(image);
  const output =
    existing && parentIds.includes(existing.id)
      ? new ImageData(new Uint8ClampedArray(image.data), image.width, image.height)
      : image;
  return registerVisualAsset(output, {
    label: resource.label,
    kind: resource.kind,
    parentIds,
    sourceTool: tool,
    params: resource.params === undefined ? workbench.params : resource.params,
  });
}
export function queueVisualTransfer(asset: VisualAsset, targetTool: string, slot: string): VisualTransfer {
  const active = pending.get(targetTool);
  if (active) throw new Error("目标工作台仍有待接收的资源，请先完成或重试该资源");
  const transfer: VisualTransfer = {
    id: `transfer-${++serial}`,
    assetId: asset.id,
    sourceTool: asset.sourceTool,
    targetTool,
    slot,
    status: "pending",
    time: Date.now(),
  };
  transfers.push(transfer);
  pending.set(targetTool, transfer);
  emit();
  return transfer;
}
export function finishVisualTransfer(id: string, error?: string) {
  const transfer = transfers.find((item) => item.id === id);
  if (!transfer) return;
  transfer.status = error ? "failed" : "received";
  transfer.error = error;
  if (pending.get(transfer.targetTool)?.id === id) pending.delete(transfer.targetTool);
  emit();
}
/** Claim once across route remounts, including while an asynchronous receiver is still running. */
export function claimVisualTransfer(id: string): boolean {
  const transfer = transfers.find((item) => item.id === id);
  if (!transfer || transfer.status !== "pending" || pending.get(transfer.targetTool)?.id !== id) return false;
  transfer.status = "receiving";
  emit();
  return true;
}
/** Test/session reset; not exposed as a destructive UI action. */
export function resetVisualWorkspace() {
  values.clear();
  workbenches.clear();
  assets.clear();
  pending.clear();
  transfers.length = 0;
  imageIds = new WeakMap();
  valueListeners.forEach((subscriptions) => subscriptions.forEach((listener) => listener()));
  emit();
}
