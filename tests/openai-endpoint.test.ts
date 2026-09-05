import { describe, expect, it, vi } from "vitest";
import fixtures from "./fixtures/openai-urls.json";
import { createOpenAiFetch, normalizeOpenAiEndpoint } from "../src/lib/llm-settings";

describe("OpenAI endpoint contract (shared with Rust)", () => {
  it.each(fixtures)("normalizes $input", ({ input, endpoint }) => {
    expect(normalizeOpenAiEndpoint(input)).toBe(endpoint);
  });
  it("rejects empty input and routes exact endpoints with request options intact", async () => {
    expect(normalizeOpenAiEndpoint("  ")).toBe("");
    const response = new Response("{}");
    const send = vi.fn<typeof fetch>().mockResolvedValue(response);
    const init = { method: "POST", body: "{}", signal: new AbortController().signal };
    expect(
      await createOpenAiFetch("https://example.test/custom#", send)("https://wrong.test/chat/completions", init),
    ).toBe(response);
    expect(send).toHaveBeenCalledWith("https://example.test/custom", init);
  });
});
