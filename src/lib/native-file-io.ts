import { asCommandError, wrapSpecta } from "@/lib/command-error";
import { syncFileReadAllowlist } from "@/lib/tauri-commands";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";

/** Authorize the selected native path before reading its bytes. */
export async function readPathBytes(path: string): Promise<Uint8Array> {
  await syncFileReadAllowlist(path);
  try {
    return new Uint8Array((await wrapSpecta(spectaCommands.readBinaryFile(path))) as ArrayBuffer);
  } catch (error) {
    throw asCommandError(error);
  }
}

/** The save dialog must authorize the final path before this call. */
export async function writePathBytes(path: string, bytes: Uint8Array): Promise<void> {
  if (bytes.byteLength > 64 * 1024 * 1024) throw new Error("文件过大（超过 64 MB）");
  const encodedPath = Array.from(new TextEncoder().encode(path), (byte) => byte.toString(16).padStart(2, "0")).join("");
  try {
    await wrapSpecta(spectaCommands.writeBinaryFile(bytes, { headers: { "x-lml-path": encodedPath } }));
  } catch (error) {
    throw asCommandError(error);
  }
}
