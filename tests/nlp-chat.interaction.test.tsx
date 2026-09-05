import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatTemplatePage from "@/pages/nlp/ChatTemplatePage";
import { loadChatMetadata } from "@/lib/nlp-chat";
import { clearChatDraft } from "@/lib/nlp-chat-draft";
vi.mock("@/lib/tools-constants", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/tauri-commands", () => ({
  listTokenizers: vi.fn().mockResolvedValue([{ model: "test/chat" }]),
  encodeTokens: vi.fn().mockResolvedValue({ tokens: [{ id: 1 }] }),
}));
vi.mock("@/lib/nlp-chat", async () => {
  const original = await vi.importActual<typeof import("@/lib/nlp-chat")>("@/lib/nlp-chat");
  return {
    ...original,
    loadChatMetadata: vi.fn(),
    renderChatInWorker: vi.fn(async (input: Parameters<typeof original.renderChat>[0]) => original.renderChat(input)),
  };
});
describe("chat template page", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    clearChatDraft();
  });
  it("edits and removes messages and toggles generation prefix", async () => {
    render(<ChatTemplatePage />);
    fireEvent.change(screen.getByLabelText("消息 2 内容"), { target: { value: "hello" } });
    await waitFor(() => expect(screen.getByLabelText("模板渲染结果").textContent).toContain("hello<|im_end|>"));
    fireEvent.click(screen.getByLabelText(/add_generation_prompt/));
    await waitFor(() =>
      expect(screen.getByLabelText("模板渲染结果").textContent).not.toContain("<|im_start|>assistant"),
    );
    fireEvent.click(screen.getByLabelText("删除消息 1"));
    expect(screen.getByLabelText("消息 1 内容")).toHaveValue("hello");
  });
  it("renders selected repository template and exposes absence as error", async () => {
    vi.mocked(loadChatMetadata).mockResolvedValueOnce({
      model: "test/chat",
      revision: "a".repeat(40),
      templates: { default: "{{ bos_token }}{{ messages[1]['content'] }}" },
      special_tokens: { bos_token: "<s>" },
    });
    render(<ChatTemplatePage />);
    await screen.findByRole("option", { name: "test/chat" });
    fireEvent.change(screen.getByLabelText("模板模型"), { target: { value: "test/chat" } });
    fireEvent.click(screen.getByRole("button", { name: "读取模型模板" }));
    await waitFor(() => expect(screen.getByLabelText("模板渲染结果").textContent).toContain("<s>"));
    expect(loadChatMetadata).toHaveBeenCalledWith("test/chat", "hf-mirror");
    vi.mocked(loadChatMetadata).mockRejectedValueOnce(new Error("模型没有 Chat Template"));
    fireEvent.click(screen.getByRole("button", { name: "读取模型模板" }));
    await screen.findByText(/模型没有 Chat Template/);
    expect(screen.getByLabelText("模板渲染结果").textContent).toBe("");
  });
  it("validates imported JSON atomically, reorders messages and preserves the draft across remount", () => {
    const view = render(<ChatTemplatePage />);
    const content = screen.getByLabelText("消息 2 内容") as HTMLTextAreaElement;
    const original = content.value;
    fireEvent.change(screen.getByLabelText("导入消息 JSON"), {
      target: { value: '[{"role":"tool","content":"bad"}]' },
    });
    fireEvent.click(screen.getByRole("button", { name: "应用 JSON" }));
    expect(screen.getByRole("alert")).toHaveTextContent("role 必须");
    expect(content).toHaveValue(original);
    fireEvent.change(screen.getByLabelText("导入消息 JSON"), {
      target: { value: '{"messages":[{"role":"user","content":"第一条"},{"role":"assistant","content":"第二条"}]}' },
    });
    fireEvent.click(screen.getByRole("button", { name: "应用 JSON" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("上移消息 2"));
    expect(screen.getByLabelText("消息 1 内容")).toHaveValue("第二条");
    fireEvent.change(screen.getByLabelText("对话上下文预算"), { target: { value: "4096" } });
    view.unmount();
    render(<ChatTemplatePage />);
    expect(screen.getByLabelText("消息 1 内容")).toHaveValue("第二条");
    expect(screen.getByLabelText("对话上下文预算")).toHaveValue(4096);
  });
  it("loads a multi-turn example and calculates input plus reserved output against a manual budget", async () => {
    render(<ChatTemplatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Few-shot 分类" }));
    expect(screen.getByLabelText("消息 6 内容")).toHaveValue("产品今天送到了。");
    await screen.findByRole("option", { name: "test/chat" });
    fireEvent.change(screen.getByLabelText("模板模型"), { target: { value: "test/chat" } });
    fireEvent.change(screen.getByLabelText("对话上下文预算"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("预留回答 Token"), { target: { value: "10" } });
    await screen.findByText(/超出预算 3 Tokens/);
    expect(screen.getByLabelText("上下文预算使用量")).toHaveAttribute("value", "100");
  });
});
