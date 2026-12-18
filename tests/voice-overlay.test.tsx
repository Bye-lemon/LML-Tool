import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VoiceOverlayPage from "@/pages/VoiceOverlayPage";

type OverlayPayload = {
  phase?: string;
  overlay_phase?: string;
  audio_level?: number;
  recorder_ready?: boolean;
  [key: string]: unknown;
};
type Listener = (event: { payload: OverlayPayload }) => void;

const api = vi.hoisted(() => ({ getVoiceStatus: vi.fn(), listen: vi.fn() }));
vi.mock("@/lib/voice-input", () => api);
vi.mock("@tauri-apps/api/event", () => ({ listen: api.listen }));

let emit: Listener | undefined;
let unlisten: ReturnType<typeof vi.fn>;

beforeEach(() => {
  emit = undefined;
  unlisten = vi.fn();
  api.getVoiceStatus.mockReset();
  api.listen.mockReset();
  // 模拟 Rust 通过 "voice-input-overlay" 事件推送；记录回调供测试手动触发。
  api.listen.mockImplementation((event: string, listener: Listener) => {
    if (event !== "voice-input-overlay") return Promise.reject(new Error(`未知事件：${event}`));
    emit = listener;
    return Promise.resolve(unlisten);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 渲染悬浮窗并等待订阅注册、初始状态落地。 */
async function mountOverlay() {
  render(<VoiceOverlayPage />);
  await waitFor(() => expect(emit).toBeDefined());
  // 让 listen 返回的 Promise 完成并执行 .then，确保 unlisten 已挂上。
  await act(async () => {});
}

/** 模拟一次 Rust 推送。 */
function push(payload: OverlayPayload) {
  if (!emit) throw new Error("尚未注册事件监听");
  act(() => {
    emit?.({ payload });
  });
}

/** 读取四根音量条当前的内联高度（px）。 */
function barHeights(): number[] {
  return Array.from(screen.getByLabelText("麦克风音量").children).map((bar) =>
    Number.parseFloat((bar as HTMLElement).style.height),
  );
}

describe("智能输入法浮层反馈", () => {
  it("结束反馈期间仍明确显示下一次录音尚未就绪", async () => {
    api.getVoiceStatus.mockResolvedValue({ phase: "preparing", overlay_phase: "sent", recorder_ready: false });
    await mountOverlay();
    expect(await screen.findByText("输入事件已发送")).toBeVisible();
    expect(screen.getByText("正在准备下一次输入")).toBeVisible();
    expect(screen.queryByText("Esc")).not.toBeInTheDocument();
  });

  it.each([
    ["preparing", "正在准备麦克风", false],
    ["ready", "可以开始输入", false],
    ["recording", "正在聆听", true],
    ["recognizing", "正在转写", true],
    ["polishing", "正在整理", true],
    ["sent", "输入事件已发送", false],
    ["copied", "结果已复制", false],
    ["blocked", "已停止自动写入", false],
    ["failed", "本次输入未完成", false],
    ["cancelled", "已取消", false],
    ["empty", "未检测到有效语音", false],
    ["warning", "已使用原转写", false],
  ])("%s 显示真实阶段与可用操作", async (overlay_phase, title, cancellable) => {
    api.getVoiceStatus.mockResolvedValue({ phase: "idle", overlay_phase, audio_level: 0.05 });
    await mountOverlay();
    expect(await screen.findByText(title)).toBeVisible();
    expect(!!screen.queryByText("Esc")).toBe(cancellable);
    expect(screen.queryByText("已输入成功")).not.toBeInTheDocument();
  });

  it("挂载读取一次初始状态，随后的阶段全部由事件推送更新", async () => {
    api.getVoiceStatus.mockResolvedValue({ phase: "preparing", overlay_phase: "preparing", recorder_ready: false });
    await mountOverlay();
    expect(await screen.findByText("正在准备麦克风")).toBeVisible();
    expect(api.getVoiceStatus).toHaveBeenCalledTimes(1);
    expect(api.listen).toHaveBeenCalledTimes(1);
    expect(api.listen).toHaveBeenCalledWith("voice-input-overlay", expect.any(Function));
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");

    push({ phase: "recording", overlay_phase: "recording", audio_level: 0.25, recorder_ready: true });
    expect(await screen.findByText("正在聆听")).toBeVisible();
    expect(screen.getByLabelText("麦克风音量")).toBeVisible();
    expect(screen.getByText("Esc")).toBeVisible();

    push({ phase: "recognizing", overlay_phase: "recognizing", audio_level: 0, recorder_ready: true });
    expect(await screen.findByText("正在转写")).toBeVisible();
    expect(screen.queryByLabelText("麦克风音量")).not.toBeInTheDocument();

    push({ phase: "idle", overlay_phase: "sent", recorder_ready: false });
    expect(await screen.findByText("输入事件已发送")).toBeVisible();
    expect(screen.getByText("正在准备下一次输入")).toBeVisible();
    expect(screen.queryByText("Esc")).not.toBeInTheDocument();
    // 推送再多，初始接口也只调用过一次。
    expect(api.getVoiceStatus).toHaveBeenCalledTimes(1);
  });

  it("音量只在录音阶段随推送变化，离开录音后不显示也不沿用旧峰值", async () => {
    api.getVoiceStatus.mockResolvedValue({
      phase: "recording",
      overlay_phase: "recording",
      audio_level: 0.2,
      recorder_ready: true,
    });
    await mountOverlay();
    expect(await screen.findByText("正在聆听")).toBeVisible();
    const initial = barHeights();
    expect(initial).toHaveLength(4);

    // 录音中的推送：音量降低时四根条都变短，音量升高时都变长。
    push({ phase: "recording", overlay_phase: "recording", audio_level: 0.05, recorder_ready: true });
    const quiet = barHeights();
    expect(quiet.every((height, index) => height < initial[index])).toBe(true);
    push({ phase: "recording", overlay_phase: "recording", audio_level: 0.8, recorder_ready: true });
    const loud = barHeights();
    expect(loud.every((height, index) => height > quiet[index])).toBe(true);

    // 非录音阶段的推送即使带着较大的 audio_level，也不显示音量条。
    push({ phase: "recognizing", overlay_phase: "recognizing", audio_level: 0.9, recorder_ready: true });
    expect(await screen.findByText("正在转写")).toBeVisible();
    expect(screen.queryByLabelText("麦克风音量")).not.toBeInTheDocument();

    // 再次录音时按新推送的 0.1 绘制，而不是沿用刚才的 0.9 或上一轮的 0.2。
    push({ phase: "recording", overlay_phase: "recording", audio_level: 0.1, recorder_ready: true });
    expect(await screen.findByText("正在聆听")).toBeVisible();
    const restarted = barHeights();
    expect(restarted.every((height, index) => height > quiet[index] && height < initial[index])).toBe(true);
  });

  it("非录音推送会把音量归零，不会把旧峰值带进下一次录音", async () => {
    api.getVoiceStatus.mockResolvedValue({
      phase: "recording",
      overlay_phase: "recording",
      audio_level: 0.8,
      recorder_ready: true,
    });
    await mountOverlay();
    expect(await screen.findByText("正在聆听")).toBeVisible();
    push({ phase: "recognizing", overlay_phase: "recognizing", audio_level: 0.9, recorder_ready: true });
    expect(await screen.findByText("正在转写")).toBeVisible();
    // 下一帧录音推送若暂未携带音量，从 0 起画（3px 下限），而不是残留 0.9。
    push({ phase: "recording", overlay_phase: "recording", recorder_ready: true });
    expect(await screen.findByText("正在聆听")).toBeVisible();
    expect(barHeights()).toEqual([3, 3, 3, 3]);
  });

  it("推送先于初始状态到达时，迟到的初始状态不会把它覆盖回旧阶段", async () => {
    let resolveInitial: ((status: OverlayPayload) => void) | undefined;
    api.getVoiceStatus.mockReturnValue(
      new Promise((resolve) => {
        resolveInitial = resolve;
      }),
    );
    render(<VoiceOverlayPage />);
    await waitFor(() => expect(emit).toBeDefined());
    push({ phase: "recording", overlay_phase: "recording", audio_level: 0.4, recorder_ready: true });
    expect(await screen.findByText("正在聆听")).toBeVisible();
    await act(async () => {
      resolveInitial?.({ phase: "preparing", overlay_phase: "preparing", recorder_ready: false });
    });
    expect(screen.getByText("正在聆听")).toBeVisible();
    expect(screen.queryByText("正在准备麦克风")).not.toBeInTheDocument();
  });

  it("卸载时调用 unlisten，并忽略卸载后才到达的事件", async () => {
    api.getVoiceStatus.mockResolvedValue({ phase: "preparing", overlay_phase: "preparing", recorder_ready: false });
    const view = render(<VoiceOverlayPage />);
    await waitFor(() => expect(emit).toBeDefined());
    await act(async () => {});
    expect(await screen.findByText("正在准备麦克风")).toBeVisible();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    view.unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
    // 模拟卸载后才送达的推送：处理函数已标记销毁，不再更新或报错。
    act(() => {
      emit?.({ payload: { phase: "recording", overlay_phase: "recording", audio_level: 0.5, recorder_ready: true } });
    });
    expect(error).not.toHaveBeenCalled();
    expect(api.getVoiceStatus).toHaveBeenCalledTimes(1);
  });

  it("订阅结果晚于卸载返回时立即退订", async () => {
    let resolveListen: ((stop: () => void) => void) | undefined;
    api.listen.mockImplementationOnce((_event: string, listener: Listener) => {
      emit = listener;
      return new Promise((resolve) => {
        resolveListen = resolve;
      });
    });
    // 初始状态永远不返回，排除它对卸载测试的干扰。
    api.getVoiceStatus.mockReturnValue(new Promise(() => {}));
    const view = render(<VoiceOverlayPage />);
    await waitFor(() => expect(emit).toBeDefined());
    view.unmount();
    const stop = vi.fn();
    await act(async () => {
      resolveListen?.(stop);
    });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("不轮询：静置 650ms 仍只读取一次初始状态", async () => {
    api.getVoiceStatus.mockResolvedValue({ phase: "idle", overlay_phase: "ready", recorder_ready: true });
    await mountOverlay();
    expect(await screen.findByText("可以开始输入")).toBeVisible();
    expect(api.getVoiceStatus).toHaveBeenCalledTimes(1);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650));
    });
    expect(api.getVoiceStatus).toHaveBeenCalledTimes(1);
    expect(api.listen).toHaveBeenCalledTimes(1);
  });
});
