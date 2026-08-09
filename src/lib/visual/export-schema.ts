/**
 * Shared visual-toolbox export envelope: `{ toolId, version, params }`.
 * Pure helpers — pair serialized text with `pickSavePath` + write APIs in pages.
 */

export interface VisualExportEnvelope {
  toolId: string;
  version: number;
  params: unknown;
}

/** Default envelope schema version when callers omit `version`. */
export const DEFAULT_ENVELOPE_VERSION = 1;

export function isEnvelope(raw: unknown): raw is VisualExportEnvelope {
  if (!raw || typeof raw !== "object") return false;
  const o = raw as Record<string, unknown>;
  return (
    typeof o.toolId === "string" &&
    o.toolId.length > 0 &&
    typeof o.version === "number" &&
    Number.isFinite(o.version) &&
    "params" in o
  );
}

export function makeEnvelope(
  toolId: string,
  params: unknown,
  version: number = DEFAULT_ENVELOPE_VERSION,
): VisualExportEnvelope {
  return { toolId, version, params };
}

/** Parse object or JSON string; returns null on invalid input (never throws). */
export function parseEnvelope(raw: unknown): VisualExportEnvelope | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isEnvelope(value)) return null;
  return { toolId: value.toolId, version: value.version, params: value.params };
}

/** Pretty-printed JSON suitable for download or file write. */
export function serializeEnvelope(envelope: VisualExportEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

export function defaultEnvelopeFilename(toolId: string): string {
  const safe = toolId.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "visual";
  return `${safe}-params.json`;
}

/**
 * Browser download of envelope JSON (no Tauri).
 * In desktop runtime, prefer: `pickSavePath(name, ["json"])` then `writeTextToFile(serializeEnvelope(env), path)`.
 */
export function downloadEnvelopeJson(envelope: VisualExportEnvelope, filename?: string): void {
  const name = filename ?? defaultEnvelopeFilename(envelope.toolId);
  const text = serializeEnvelope(envelope);
  const bytes = new TextEncoder().encode(text);
  const blob = new Blob([bytes], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name.endsWith(".json") ? name : `${name}.json`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Payload ready for Tauri save: use with `pickSavePath(suggestedName, ["json"])` + text write. */
export function prepareEnvelopeSave(envelope: VisualExportEnvelope): { text: string; suggestedName: string } {
  return {
    text: serializeEnvelope(envelope),
    suggestedName: defaultEnvelopeFilename(envelope.toolId),
  };
}
