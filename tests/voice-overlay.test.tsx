import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import VoiceOverlayPage from "@/pages/VoiceOverlayPage";
const api = vi.hoisted(() => ({ getVoiceStatus: vi.fn() }));
vi.mock("@/lib/voice-input", () => api);
afterEach(cleanup);
describe("智能输入法浮层反馈", () => {
  it("结束反馈期间仍明确显示下一次录音尚未就绪", async () => {
    api.getVoiceStatus.mockResolvedValue({ phase: "preparing", overlay_phase: "sent", recorder_ready: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <VoiceOverlayPage />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("输入事件已发送")).toBeVisible();
    expect(screen.getByText("正在准备下一次输入")).toBeVisible();
    expect(screen.queryByText("Esc")).not.toBeInTheDocument();
    client.clear();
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
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <VoiceOverlayPage />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(title)).toBeVisible();
    expect(!!screen.queryByText("Esc")).toBe(cancellable);
    expect(screen.queryByText("已输入成功")).not.toBeInTheDocument();
    client.clear();
  });
});
