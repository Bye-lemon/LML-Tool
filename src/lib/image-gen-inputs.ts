import type { QueuedImageTask } from "./image-gen-queue";

export interface ImageGenInput {
  path: string;
  label: string;
  kind: "reference" | "source" | "mask";
}

export function imageGenInputs(task: QueuedImageTask): ImageGenInput[] {
  if (task.request.mode === "generate") {
    return (task.request.request.reference_image_paths ?? []).map((path, index) => ({
      path,
      label: `参考图 ${index + 1}`,
      kind: "reference",
    }));
  }
  const request = task.request.request;
  return [
    ...request.image_paths.map((path, index): ImageGenInput => ({ path, label: `原图 ${index + 1}`, kind: "source" })),
    ...(request.mask_path ? [{ path: request.mask_path, label: "蒙版", kind: "mask" as const }] : []),
  ];
}
