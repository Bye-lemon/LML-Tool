import type { ImageGenServiceRow } from "../types";

export function parseImageGenFormData(data: Record<string, unknown>): {
  active: string;
  services: ImageGenServiceRow[];
} {
  const root = data.image_gen;
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    return { active: "", services: [] };
  }
  const section = root as Record<string, unknown>;
  const active = String(section.active ?? "");
  const servicesRaw = section.services;
  if (!servicesRaw || typeof servicesRaw !== "object" || Array.isArray(servicesRaw)) {
    return { active, services: [] };
  }
  const services = Object.entries(servicesRaw as Record<string, Record<string, unknown>>).map(([id, svc], index) => ({
    key: `image-gen-${index}`,
    id,
    label: String(svc.label ?? id),
    base_url: String(svc.base_url ?? ""),
    api_key: String(svc.api_key ?? ""),
    model: String(svc.model ?? "gpt-image-2"),
  }));
  return { active, services };
}

export function serializeImageGenForm(data: {
  active: string;
  services: ImageGenServiceRow[];
}): Record<string, unknown> {
  const servicesOut: Record<string, unknown> = {};
  for (const row of data.services) {
    const id = row.id.trim();
    if (!id) continue;
    servicesOut[id] = {
      label: row.label.trim() || id,
      base_url: row.base_url.trim(),
      api_key: row.api_key.trim(),
      model: row.model.trim() || "gpt-image-2",
    };
  }
  const ids = Object.keys(servicesOut);
  const active = data.active.trim();
  return {
    image_gen: {
      active: active && ids.includes(active) ? active : (ids[0] ?? ""),
      services: servicesOut,
    },
  };
}
