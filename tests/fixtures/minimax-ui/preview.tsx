// Isolated visual fixtures. No provider calls or production routes use this entry.
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  MiniMaxSubscriptionPage,
  MiniMaxSynthesizePage,
  MiniMaxTranscribePage,
} from "../../../src/pages/minimax/MiniMaxPages";
import "../../../src/index.css";
const params = new URLSearchParams(location.search);
const state = params.get("state") ?? "subscription";
if (params.get("theme") === "dark") document.documentElement.classList.add("dark");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const now = Date.now();
client.setQueryData(["minimax", "status"], {
  version: "mmx 1.0.27",
  authenticated: true,
  method: "oauth",
  account: "视觉验收账户",
  quota: {
    model_remains: [
      {
        model_name: "语音合成",
        current_interval_total_count: 240,
        current_interval_usage_count: 54,
        current_interval_remaining_percent: 77.5,
        end_time: now + 7200000,
        current_weekly_total_count: 1800,
        current_weekly_usage_count: 765,
        current_weekly_remaining_percent: 57.5,
        weekly_end_time: now + 172800000,
      },
      {
        model_name: "语音转录",
        current_interval_total_count: 120,
        current_interval_usage_count: 105,
        current_interval_remaining_percent: 12.5,
        end_time: now + 7200000,
        current_weekly_total_count: 800,
        current_weekly_usage_count: 244,
        current_weekly_remaining_percent: 69.5,
        weekly_end_time: now + 172800000,
      },
    ],
  },
});
client.setQueryData(["minimax", "voices"], ["Chinese_Warm_Narrator", "Chinese_Clear_Female"]);
// A deterministic WAV with silence and varying amplitude tests actual PCM decoding.
const rate = 16000,
  length = rate * 40;
const data = new ArrayBuffer(44 + length * 2),
  view = new DataView(data);
const ascii = (offset: number, value: string) =>
  [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
ascii(0, "RIFF");
view.setUint32(4, 36 + length * 2, true);
ascii(8, "WAVE");
ascii(12, "fmt ");
view.setUint32(16, 16, true);
view.setUint16(20, 1, true);
view.setUint16(22, 1, true);
view.setUint32(24, rate, true);
view.setUint32(28, rate * 2, true);
view.setUint16(32, 2, true);
view.setUint16(34, 16, true);
ascii(36, "data");
view.setUint32(40, length * 2, true);
for (let i = 0; i < length; i++) {
  const t = i / rate;
  const envelope = t % 2 < 0.25 ? 0 : 0.15 + 0.65 * Math.abs(Math.sin(t * 2.2));
  view.setInt16(44 + i * 2, Math.sin(t * 440 * Math.PI * 2) * envelope * 32767, true);
}
if (state === "speech")
  client.setQueryData(["minimax", "speech"], {
    blob: new Blob([data], { type: "audio/wav" }),
    voice: "Chinese_Warm_Narrator",
    format: "wav",
    text: "这是一段用于验证播放与波形的测试音频。",
  });
if (state === "transcript")
  client.setQueryData(["minimax", "transcript"], {
    text: "00:00:00.000 --> 00:00:03.200\n今天的会议主要讨论产品发布安排。\n\n00:00:03.200 --> 00:00:08.000\n请在本周五之前完成最终确认。",
    format: "vtt",
    name: "发布会议录音.wav",
  });
if (state === "missing")
  client.setQueryData(["minimax", "status"], {
    version: "mmx 1.0.27",
    authenticated: false,
    quota: null,
    quotaError: "认证未确认，无法读取配额",
  });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    {state === "speech" || state === "empty" ? (
      <MiniMaxSynthesizePage />
    ) : state === "transcript" ? (
      <MiniMaxTranscribePage />
    ) : (
      <MiniMaxSubscriptionPage />
    )}
  </QueryClientProvider>,
);
