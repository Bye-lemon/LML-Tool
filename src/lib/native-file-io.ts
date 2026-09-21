import { base64ToUint8Array } from "@/lib/base64";
import { encodeFileAsBase64, syncFileReadAllowlist } from "@/lib/tauri-commands";

/** Authorize the selected native path before reading its bytes. */
export async function readPathBytes(path: string): Promise<Uint8Array> {
  await syncFileReadAllowlist(path);
  return base64ToUint8Array(await encodeFileAsBase64(path, false));
}
