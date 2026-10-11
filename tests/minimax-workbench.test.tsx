import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniMaxSubscriptionPage, MiniMaxSynthesizePage, MiniMaxTranscribePage } from "@/pages/minimax/MiniMaxPages";
import { formControl } from "./helpers/form-control";
const api = vi.hoisted(() => ({
  status: vi.fn(),
  voices: vi.fn(),
  synthesize: vi.fn(),
  transcribe: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@/lib/minimax", async (original) => ({
  ...(await original<object>()),
  minimaxStatus: api.status,
  minimaxVoices: api.voices,
  minimaxSynthesize: api.synthesize,
  minimaxTranscribe: api.transcribe,
}));
vi.mock("@/lib/browser-download", () => ({ downloadBlob: api.download }));
let client: QueryClient;
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  api.voices.mockResolvedValue(["Chinese_voice"]);
  api.synthesize.mockResolvedValue({ base64: "YXVkaW8=", format: "mp3" });
  api.transcribe.mockResolvedValue("识别文本");
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:audio") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  client.clear();
});
function mount(page: React.ReactNode) {
  return render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

it("shows unconfirmed authentication with a login path and no invented quota", async () => {
  api.status.mockResolvedValue({ version: "mmx 1.0.27", authenticated: false, quota: null });
  mount(<MiniMaxSubscriptionPage />);
  await screen.findByText("认证未确认");
  expect(screen.getByText("mmx auth login")).toBeInTheDocument();
  expect(screen.queryByText("订阅配额")).not.toBeInTheDocument();
});
it("distinguishes quota from balance and exposes refresh failures", async () => {
  api.status.mockResolvedValueOnce({
    version: "mmx 1.0.27",
    authenticated: true,
    method: "oauth",
    quota: {
      model_remains: [
        {
          model_name: "speech",
          current_interval_total_count: 100,
          current_interval_usage_count: 20,
          current_interval_remaining_percent: 80,
        },
      ],
    },
  });
  mount(<MiniMaxSubscriptionPage />);
  await screen.findByText("speech");
  expect(screen.getByRole("img", { name: "当前周期：剩余比例：80%" })).toBeInTheDocument();
  api.status.mockResolvedValueOnce({
    version: "mmx 1.0.27",
    authenticated: true,
    quota: { available_amount: 12 },
    quotaError: null,
  });
  fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
  await screen.findByText("账户余额");
  expect(screen.queryByText("speech")).not.toBeInTheDocument();
  api.status.mockResolvedValueOnce({ version: "mmx 1.0.27", authenticated: true, quota: null, quotaError: "请求失败" });
  fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
  await screen.findByText("配额查询失败：请求失败");
  expect(screen.queryByText("账户余额")).not.toBeInTheDocument();
});
it("renders unified subscription percentages when the API omits absolute counts", async () => {
  api.status.mockResolvedValue({
    version: "mmx 1.0.27",
    authenticated: true,
    quota: {
      model_remains: [
        {
          model_name: "general",
          current_interval_total_count: 0,
          current_interval_usage_count: 0,
          current_interval_remaining_percent: 99,
          current_interval_status: 1,
          current_weekly_total_count: 0,
          current_weekly_usage_count: 0,
          current_weekly_remaining_percent: 99,
          current_weekly_status: 1,
        },
      ],
    },
  });
  mount(<MiniMaxSubscriptionPage />);
  await screen.findByText("统一订阅额度");
  expect(screen.getByRole("img", { name: "当前周期：剩余比例：99%" })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "本周：剩余比例：99%" })).toBeInTheDocument();
  expect(screen.getAllByText("接口未提供总额度")).toHaveLength(2);
  expect(screen.getAllByText("已用：1% · 剩余：99%")).toHaveLength(2);
  expect(screen.queryByText(/总额度：0/)).not.toBeInTheDocument();
});
it("validates audio, preserves transcript format and exports edited text", async () => {
  mount(<MiniMaxTranscribePage />);
  expect(screen.getByRole("button", { name: "开始转录" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("选择音频", { selector: "input" }), {
    target: { files: [new File([], "empty.mp3")] },
  });
  await screen.findByText("音频必须非空且不超过 50 MB。");
  fireEvent.change(screen.getByLabelText("选择音频", { selector: "input" }), {
    target: { files: [new File(["audio"], "audio.mp3")] },
  });
  fireEvent.change(formControl(screen.getByLabelText("结果格式")), { target: { value: "srt" } });
  fireEvent.click(screen.getByRole("button", { name: "开始转录" }));
  await screen.findByDisplayValue("识别文本");
  expect(api.transcribe).toHaveBeenCalledWith(expect.objectContaining({ name: "audio.mp3" }), "", "srt");
  fireEvent.change(screen.getByLabelText("转录结果"), { target: { value: "修订字幕" } });
  fireEvent.click(screen.getByRole("button", { name: "导出结果" }));
  expect(api.download).toHaveBeenCalledWith(expect.any(Blob), "transcript.srt");
});
it("keeps an in-flight synthesis and its result across page navigation", async () => {
  let finish!: (result: { base64: string; format: string }) => void;
  api.synthesize.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = mount(<MiniMaxSynthesizePage />);
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  fireEvent.click(await screen.findByRole("button", { name: "选用Chinese_voice" }));
  fireEvent.click(screen.getByRole("button", { name: "使用此音色" }));
  fireEvent.change(screen.getByLabelText("配音文本"), { target: { value: "测试配音" } });
  fireEvent.click(screen.getByRole("button", { name: "生成配音" }));
  await waitFor(() =>
    expect(api.synthesize).toHaveBeenCalledWith({ text: "测试配音", voice: "Chinese_voice", speed: 1, format: "mp3" }),
  );
  first.unmount();
  const second = mount(<MiniMaxSynthesizePage />);
  await screen.findByText("正在生成配音，请等待…");
  expect(screen.getByRole("button", { name: "生成配音" })).toBeDisabled();
  finish({ base64: "YXVkaW8=", format: "mp3" });
  await screen.findByRole("button", { name: "保存音频" });
  expect(screen.getByText("测试配音")).toBeInTheDocument();
  second.unmount();
  mount(<MiniMaxSynthesizePage />);
  expect(screen.getByRole("button", { name: "保存音频" })).toBeInTheDocument();
});
it("shows speech errors without automatically resubmitting", async () => {
  api.synthesize.mockRejectedValue(new Error("配额不足"));
  mount(<MiniMaxSynthesizePage />);
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  fireEvent.click(await screen.findByRole("button", { name: "选用Chinese_voice" }));
  fireEvent.click(screen.getByRole("button", { name: "使用此音色" }));
  fireEvent.change(screen.getByLabelText("配音文本"), { target: { value: "测试配音" } });
  fireEvent.click(screen.getByRole("button", { name: "生成配音" }));
  await screen.findByText("配额不足");
  expect(api.synthesize).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "生成配音" })).toBeEnabled();
});

it("applies a voice only after confirmation and discards a cancelled draft", async () => {
  mount(<MiniMaxSynthesizePage />);
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  fireEvent.click(await screen.findByRole("button", { name: "选用Chinese_voice" }));
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.getByText("尚未选择音色")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  expect(screen.getByRole("button", { name: "使用此音色" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "选用Chinese_voice" }));
  fireEvent.click(screen.getByRole("button", { name: "使用此音色" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getAllByText("Chinese_voice").length).toBeGreaterThan(0);
});

it("saves a manual ID independently of cancellation and restores it on remount", async () => {
  api.voices.mockRejectedValue(new Error("列表读取失败"));
  const page = mount(<MiniMaxSynthesizePage />);
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  await screen.findByText("列表读取失败");
  fireEvent.click(screen.getByRole("button", { name: "手动输入 ID" }));
  fireEvent.change(screen.getByLabelText("音色名称（可选）"), { target: { value: "我的解说" } });
  fireEvent.change(screen.getByLabelText("音色 ID"), { target: { value: "narrator_123" } });
  fireEvent.click(screen.getByRole("button", { name: "保存到我的音色" }));
  await screen.findByText("已保存，确认后使用");
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.getByText("尚未选择音色")).toBeInTheDocument();
  page.unmount();
  mount(<MiniMaxSynthesizePage />);
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  fireEvent.click(screen.getByRole("button", { name: /我的音色/ }));
  fireEvent.click(screen.getByRole("button", { name: "选用我的解说" }));
  fireEvent.click(screen.getByRole("button", { name: "使用此音色" }));
  fireEvent.change(screen.getByLabelText("配音文本"), { target: { value: "配音内容" } });
  fireEvent.click(screen.getByRole("button", { name: "生成配音" }));
  await waitFor(() =>
    expect(api.synthesize).toHaveBeenCalledWith({ text: "配音内容", voice: "narrator_123", speed: 1, format: "mp3" }),
  );
});

it("preserves manual input when saving fails and allows using it without saving", async () => {
  mount(<MiniMaxSynthesizePage />);
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  fireEvent.click(screen.getByRole("button", { name: "手动输入 ID" }));
  fireEvent.change(screen.getByLabelText("音色 ID"), { target: { value: "bad id" } });
  fireEvent.click(screen.getByRole("button", { name: "保存到我的音色" }));
  expect(screen.getByRole("alert")).toHaveTextContent("不含空白字符");
  fireEvent.change(screen.getByLabelText("音色 ID"), { target: { value: "manual_voice" } });
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  fireEvent.click(screen.getByRole("button", { name: "保存到我的音色" }));
  expect(screen.getByRole("alert")).toHaveTextContent("保存失败");
  expect(screen.getByLabelText("音色 ID")).toHaveValue("manual_voice");
  fireEvent.click(screen.getByRole("button", { name: "暂选此 ID" }));
  fireEvent.click(screen.getByRole("button", { name: "使用此音色" }));
  expect(screen.getByText("手动 ID")).toBeInTheDocument();
  write.mockRestore();
});

it("filters official voices, collects them and discards selection with Escape", async () => {
  api.voices.mockResolvedValue(["male-qn-jingying", "female-shaonv", "Unknown_voice"]);
  mount(<MiniMaxSynthesizePage />);
  fireEvent.click(screen.getByRole("button", { name: "更换音色" }));
  await screen.findByRole("button", { name: "选用少女" });
  fireEvent.click(screen.getByRole("button", { name: "女声" }));
  expect(screen.queryByRole("button", { name: "选用精英青年" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "收藏少女" }));
  fireEvent.click(screen.getByRole("button", { name: /我的音色/ }));
  fireEvent.change(screen.getByLabelText("搜索音色名称或 ID"), { target: { value: "female-shaonv" } });
  fireEvent.click(screen.getByRole("button", { name: "选用少女" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByText("尚未选择音色")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "更换音色" })).toHaveFocus();
});
