import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpeechPlayer } from "@/pages/minimax/SpeechPlayer";

const close = vi.fn().mockResolvedValue(undefined);
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:test") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      close = close;
      decodeAudioData = vi
        .fn()
        .mockResolvedValue({ numberOfChannels: 1, getChannelData: () => new Float32Array([0, 0.2, -0.6, 0]) });
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function source() {
  const blob = new Blob(["test"], { type: "audio/wav" });
  Object.defineProperty(blob, "arrayBuffer", { value: async () => new ArrayBuffer(4) });
  return blob;
}
it("renders decoded amplitudes, seeks by keyboard and releases resources", async () => {
  const { container, unmount } = render(<SpeechPlayer blob={source()} />);
  await screen.findByRole("img", { name: "真实音频振幅波形" });
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 20 });
  fireEvent.loadedMetadata(audio);
  const slider = screen.getByRole("slider", { name: "播放位置" });
  fireEvent.keyDown(slider, { key: "End" });
  expect(audio.currentTime).toBe(20);
  fireEvent.click(screen.getByRole("button", { name: "回到开头" }));
  expect(audio.currentTime).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "播放配音" }));
  await waitFor(() => expect(audio.play).toHaveBeenCalled());
  fireEvent.play(audio);
  expect(screen.getByRole("button", { name: "暂停配音" })).toBeInTheDocument();
  unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test");
  expect(close).toHaveBeenCalled();
});
it("retains playback when waveform decoding fails and reports playback failure", async () => {
  vi.stubGlobal("AudioContext", undefined);
  vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(new Error("unsupported"));
  render(<SpeechPlayer blob={source()} />);
  await screen.findByText("此音频暂时无法绘制波形，仍可尝试播放或保存。");
  fireEvent.click(screen.getByRole("button", { name: "播放配音" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("无法播放此音频");
});
