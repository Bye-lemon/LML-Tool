import { Channel } from "@tauri-apps/api/core";
import { requireModelToolchainDesktop } from "@/lib/model-toolchain-command";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

export interface PodmanOutput {
  digest?: string | null;
  phase?: string | null;
  stream: string;
  text: string;
  completedBytes?: number | null;
  totalBytes?: number | null;
}
export interface PodmanResult {
  exitCode: number | null;
  cancelled: boolean;
  error: string | null;
  path: string | null;
}
export const cancelPodmanOperation = (id: string) => (
  requireModelToolchainDesktop(),
  wrapSpecta(spectaCommands.cancelPodmanOperation(id))
);
function channel(onOutput: (output: PodmanOutput) => void) {
  requireModelToolchainDesktop();
  const output = new Channel<PodmanOutput>();
  output.onmessage = onOutput;
  return output;
}
export const downloadRegistryImage = (
  id: string,
  image: string,
  platform: string,
  onOutput: (output: PodmanOutput) => void,
) => (
  requireModelToolchainDesktop(),
  wrapSpecta(spectaCommands.downloadRegistryImage(id, image, platform, channel(onOutput)))
);
