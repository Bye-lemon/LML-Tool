/** Keep the object URL alive until the browser has accepted the download. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadBytes(bytes: Uint8Array, mime: string | null, filename: string): void {
  downloadBlob(new Blob([Uint8Array.from(bytes)], { type: mime || "application/octet-stream" }), filename);
}
