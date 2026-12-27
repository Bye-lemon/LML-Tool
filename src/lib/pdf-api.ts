import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

/** Establish the PDF-specific grant before reading; do not bypass it with a filename. */
export async function readPdfPathBytes(path: string): Promise<Uint8Array> {
  await wrapSpectaVoid(spectaCommands.syncPdfReadAllowlist(path));
  return new Uint8Array((await wrapSpecta(spectaCommands.readPdfBinary(path))) as ArrayBuffer);
}

/** The native picker establishes the backend path grant. */
export function pickPdfFile() {
  return wrapSpecta(spectaCommands.pickPdfFile());
}

export function consumeStartupPdf() {
  return wrapSpecta(spectaCommands.consumeStartupPdf());
}

export function revealPdfInExplorer(path: string) {
  return wrapSpectaVoid(spectaCommands.revealInExplorer(path));
}
