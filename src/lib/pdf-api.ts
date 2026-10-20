import { invokeCommand } from "@/lib/command-error";

/** Establish the PDF-specific grant before reading; do not bypass it with a filename. */
export async function readPdfPathBytes(path: string): Promise<Uint8Array> {
  await invokeCommand("sync_pdf_read_allowlist", { path });
  return new Uint8Array(await invokeCommand<ArrayBuffer>("read_pdf_binary", { path }));
}

/** The native picker establishes the backend path grant. */
export function pickPdfFile() {
  return invokeCommand<string | { path?: string } | null>("pick_pdf_file");
}

export function consumeStartupPdf() {
  return invokeCommand<string | null>("consume_startup_pdf");
}

export function revealPdfInExplorer(path: string) {
  return invokeCommand<void>("reveal_in_explorer", { path });
}
