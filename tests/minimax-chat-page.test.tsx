import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import MiniMaxChatPage from "@/pages/minimax/MiniMaxChatPage";
const api = vi.hoisted(() => ({ generate: vi.fn(), save: vi.fn().mockResolvedValue(undefined) }));
const audio = vi.hoisted(() => ({ transcribe: vi.fn(), synthesize: vi.fn() }));
vi.mock("@/lib/minimax", async (original) => ({
  ...(await original<typeof import("@/lib/minimax")>()),
  minimaxTranscribe: audio.transcribe,
  minimaxSynthesize: audio.synthesize,
}));
vi.mock("@/lib/voice-recording", async (original) => ({
  ...(await original<typeof import("@/lib/voice-recording")>()),
  recordingWave: async () => new File(["wav"], "voice.wav"),
}));
vi.mock("@/lib/minimax-chat", async (original) => {
  const actual = await original<typeof import("@/lib/minimax-chat")>();
  return {
    ...actual,
    minimaxChat: actual.createChatController({
      load: async () => ({ version: 1, threads: [] }),
      save: api.save,
      generate: api.generate,
    }),
  };
});
afterEach(cleanup);
it("uses the assistant-ui composer, keeps running history across navigation and renders Markdown", async () => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  let finish!: (text: string) => void;
  api.generate.mockImplementation((_input, _signal, receive) => {
    receive("部分内容", {
      reasoning: "先核对资料",
      tools: [{ id: "t1", name: "web_search", args: { query: "MiniMax" }, status: "complete", result: "搜索结果" }],
    });
    return new Promise<string>((resolve) => {
      finish = resolve;
    });
  });
  const first = render(<MiniMaxChatPage />);
  await waitFor(() => expect(screen.getAllByRole("button", { name: "新建会话" }).at(-1)).toBeEnabled());
  fireEvent.click(screen.getAllByRole("button", { name: "新建会话" }).at(-1)!);
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "用户问题" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("部分内容");
  expect(screen.getByRole("button", { name: "停止生成" })).toBeInTheDocument();
  first.unmount();
  render(<MiniMaxChatPage />);
  expect(screen.getByRole("button", { name: "停止生成" })).toBeInTheDocument();
  finish("# 回答标题\n\n这是**回答正文**。\n\n```js\nconst x = 1;\n```");
  await screen.findByRole("heading", { name: "回答标题" });
  expect(screen.getByText("回答正文")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "复制代码" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "重新生成" })).toBeEnabled();
  expect(api.generate).toHaveBeenCalledTimes(1);
  expect(screen.getByText("思考过程")).toBeInTheDocument();
  expect(screen.getByText(/联网搜索 · 完成/)).toBeInTheDocument();
  audio.synthesize.mockRejectedValueOnce(new Error("额度不足"));
  fireEvent.click(screen.getByRole("button", { name: /^播报$/ }));
  await screen.findByText("额度不足");
  expect(audio.synthesize.mock.calls[0][0].text).not.toContain("const x");
  fireEvent.click(screen.getByRole("button", { name: "停止播报" }));
  const stopTrack = vi.fn();
  let capture!: FakeRecorder;
  class FakeRecorder {
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    constructor() {
      // Keep the test driver attached to the recorder created by the component.
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      capture = this;
    }
    start() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["recording"]) });
      this.onstop?.();
    }
  }
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }) },
  });
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  audio.transcribe.mockResolvedValue("语音识别文字");
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "原有草稿" } });
  fireEvent.click(screen.getByRole("button", { name: "语音输入" }));
  await screen.findByRole("button", { name: "结束并转录" });
  expect(capture.state).toBe("recording");
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "结束并转录" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "消息" })).toHaveValue("原有草稿\n语音识别文字"));
  expect(stopTrack).toHaveBeenCalled();
  expect(api.generate).toHaveBeenCalledTimes(1);
  audio.transcribe.mockRejectedValueOnce(new Error("网络暂时不可用"));
  fireEvent.click(screen.getByRole("button", { name: "语音输入" }));
  await screen.findByRole("button", { name: "结束并转录" });
  fireEvent.click(screen.getByRole("button", { name: "结束并转录" }));
  await screen.findByText("网络暂时不可用");
  expect(screen.getByRole("textbox", { name: "消息" })).toHaveValue("原有草稿\n语音识别文字");
  expect(screen.getByRole("button", { name: "保存录音" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "重试转录" }));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "消息" })).toHaveValue("原有草稿\n语音识别文字\n语音识别文字"),
  );
  expect(screen.queryByRole("button", { name: "重试转录" })).not.toBeInTheDocument();
  let finishOld!: (text: string) => void;
  audio.transcribe.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finishOld = resolve;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "语音输入" }));
  await screen.findByRole("button", { name: "结束并转录" });
  fireEvent.click(screen.getByRole("button", { name: "结束并转录" }));
  await waitFor(() => expect(finishOld).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: /^取消$/ }));
  await screen.findByRole("button", { name: "重试转录" });
  finishOld("不应写入的旧结果");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  expect(screen.getByRole("textbox", { name: "消息" })).not.toHaveValue(expect.stringContaining("不应写入"));
  fireEvent.click(screen.getByRole("button", { name: "丢弃录音" }));
  fireEvent.click(screen.getByRole("button", { name: "模型与设置" }));
  await screen.findByRole("heading", { name: "回答播报" });
  fireEvent.change(screen.getByRole("spinbutton", { name: "播报语速" }), { target: { value: "1.4" } });
  fireEvent.click(screen.getByRole("button", { name: /^取消$/ }));
  fireEvent.click(screen.getByRole("button", { name: "模型与设置" }));
  expect(screen.getByRole("spinbutton", { name: "播报语速" })).toHaveValue(1);
  fireEvent.change(screen.getByRole("spinbutton", { name: "播报语速" }), { target: { value: "1.4" } });
  fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
  expect(screen.queryByRole("button", { name: "语音设置" })).not.toBeInTheDocument();
  vi.unstubAllGlobals();
});
