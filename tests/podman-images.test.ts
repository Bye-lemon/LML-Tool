import { expect, it, vi } from "vitest";
import { cancelPodmanOperation, downloadRegistryImage } from "@/lib/podman-images";
const invoke = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/lib/model-toolchain-command", () => ({
  requireModelToolchainDesktop: () => {},
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = () => {};
  },
}));
it("uses a direct registry download and scoped cancellation without a container client", async () => {
  await downloadRegistryImage("job", "alpine:latest", "linux/arm64", () => {});
  expect(invoke).toHaveBeenCalledWith(
    "download_registry_image",
    expect.objectContaining({ id: "job", image: "alpine:latest", platform: "linux/arm64" }),
    undefined,
  );
  await cancelPodmanOperation("job");
  expect(invoke).toHaveBeenLastCalledWith("cancel_podman_operation", { id: "job" }, undefined);
});
