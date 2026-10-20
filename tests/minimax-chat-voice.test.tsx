import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatSpeechAction, ChatVoiceProvider } from "@/pages/minimax/ChatVoice";

const audioApi = vi.hoisted(() => ({ synthesize: vi.fn() }));
vi.mock("@/lib/minimax", async (original) => ({
  ...(await original<typeof import("@/lib/minimax")>()),
  minimaxSynthesize: audioApi.synthesize,
}));
beforeEach(() => {
  audioApi.synthesize.mockReset();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:voice");
      static revokeObjectURL = vi.fn();
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const show = () =>
  render(
    <ChatVoiceProvider>
      <ChatSpeechAction id="a" text="回答正文" />
    </ChatVoiceProvider>,
  );

it("plays with one click, ends cleanly and replays cached speech without a second synthesis request", async () => {
  audioApi.synthesize.mockResolvedValue({ base64: "YXVkaW8=", format: "mp3" });
  const view = show();
  fireEvent.click(screen.getByRole("button", { name: "播报" }));
  await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce());
  const element = view.container.querySelector("audio")!;
  expect(element).not.toHaveAttribute("controls");
  expect(screen.queryByRole("button", { name: "保存音频" })).not.toBeInTheDocument();
  fireEvent.ended(element);
  fireEvent.click(screen.getByRole("button", { name: "播报" }));
  await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2));
  expect(audioApi.synthesize).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "停止播报" }));
  expect(view.container.querySelector("audio")).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it("retries failures through the original playback button", async () => {
  audioApi.synthesize.mockRejectedValueOnce(new Error("额度不足"));
  show();
  fireEvent.click(screen.getByRole("button", { name: "播报" }));
  await screen.findByText("额度不足");
  expect(screen.queryByRole("button", { name: "重试播报" })).not.toBeInTheDocument();
  audioApi.synthesize.mockResolvedValue({ base64: "YXVkaW8=", format: "mp3" });
  fireEvent.click(screen.getByRole("button", { name: "播报" }));
  await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce());
  expect(screen.queryByText("额度不足")).not.toBeInTheDocument();
});

it("returns a blocked autoplay attempt to the same button and reuses the audio on retry", async () => {
  vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new Error("NotAllowedError"));
  audioApi.synthesize.mockResolvedValue({ base64: "YXVkaW8=", format: "mp3" });
  show();
  fireEvent.click(screen.getByRole("button", { name: "播报" }));
  await screen.findByText("播放未启动，请再次点击播报。");
  fireEvent.click(screen.getByRole("button", { name: "播报" }));
  await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2));
  expect(audioApi.synthesize).toHaveBeenCalledOnce();
});
