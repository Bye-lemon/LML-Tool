export function base64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function resolvePath(pathOrRef: string | { path?: string } | null | undefined): string {
  if (typeof pathOrRef === "string") return pathOrRef;
  if (pathOrRef && typeof pathOrRef === "object" && pathOrRef.path != null) return String(pathOrRef.path);
  return String(pathOrRef ?? "");
}

export function splitBase64Input(text: string) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return { mime: null as string | null, payload: "", size: 0, valid: false };
  let mime: string | null = null;
  let payload = trimmed;
  if (trimmed.startsWith("data:")) {
    const match = trimmed.match(/^data:([^;]*);base64,([\s\S]*)$/i);
    if (!match) return { mime: null, payload: "", size: 0, valid: false, error: "Data URI 格式无效" };
    mime = match[1] || null;
    payload = match[2].replace(/\s/g, "");
  } else {
    payload = trimmed.replace(/\s/g, "");
  }
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  const size = Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
  return { mime, payload, size, valid: payload.length > 0 };
}
