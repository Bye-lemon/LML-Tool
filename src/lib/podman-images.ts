import { Channel } from "@tauri-apps/api/core";
import { invokeModelToolchain as invokeCommand, requireModelToolchainDesktop } from "@/lib/model-toolchain-command";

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
export const cancelPodmanOperation = (id: string) => invokeCommand<boolean>("cancel_podman_operation", { id });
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
) => invokeCommand<PodmanResult | null>("download_registry_image", { id, image, platform, output: channel(onOutput) });
