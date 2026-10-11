// Uses the installed MMX SDK and its existing credential/config loader.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const { MiniMaxSDK } = await import(pathToFileURL(process.argv[2]).href);
const input = JSON.parse(readFileSync(process.argv[3], "utf8"));
const sdk = new MiniMaxSDK({});
const messages = input.messages;
const state = { text: "", reasoning: "", tools: [] };
const emit = () => process.stdout.write(JSON.stringify(state) + "\n");
const tools = [
  {
    name: "web_search",
    description: "Search the web through MiniMax. Use for facts needing current verification.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "subscription_status",
    description: "Read the current MiniMax account quota.",
    input_schema: { type: "object", properties: {} },
  },
];
try {
  for (let round = 0; round < 4; round++) {
    const blocks = [];
    const argumentsByIndex = new Map();
    const request = {
      model: input.model,
      messages,
      max_tokens: input.maxTokens,
      temperature: input.temperature,
      stream: true,
      ...(input.system ? { system: input.system } : {}),
      ...(input.toolsEnabled ? { tools } : {}),
    };
    for await (const event of sdk.text.chatStream(request)) {
      if (event.type === "content_block_start") {
        const block = structuredClone(event.content_block);
        blocks[event.index] = block;
        if (block.type === "tool_use") {
          state.tools.push({ id: block.id, name: block.name, args: block.input ?? {}, status: "pending" });
          emit();
        }
        if (block.type === "text") {
          state.text += block.text ?? "";
          emit();
        }
        if (block.type === "thinking") {
          state.reasoning += block.thinking ?? "";
          emit();
        }
      } else if (event.type === "content_block_delta") {
        const block = blocks[event.index];
        const delta = event.delta;
        if (!block) continue;
        if (delta.type === "text_delta") {
          block.text += delta.text;
          state.text += delta.text;
        }
        if (delta.type === "thinking_delta") {
          block.thinking += delta.thinking;
          state.reasoning += delta.thinking;
        }
        if (delta.type === "signature_delta") block.signature = (block.signature ?? "") + delta.signature;
        if (delta.type === "input_json_delta")
          argumentsByIndex.set(event.index, (argumentsByIndex.get(event.index) ?? "") + delta.partial_json);
        emit();
      }
    }
    const calls = blocks.filter((block) => block?.type === "tool_use");
    if (calls.length > 16 || state.tools.length > 64) throw new Error("Tool limit");
    if (!calls.length) break;
    if (!input.toolsEnabled) throw new Error("Unexpected tool request");
    const results = [];
    for (const call of calls) {
      const index = blocks.indexOf(call);
      const raw = argumentsByIndex.get(index);
      const record = state.tools.find((tool) => tool.id === call.id);
      try {
        if (raw) call.input = JSON.parse(raw);
        if (!call.input || typeof call.input !== "object" || Array.isArray(call.input))
          throw new Error("Invalid tool arguments");
        record.args = call.input;
        record.status = "running";
        emit();
        let result;
        if (round === 3) throw new Error("已达到工具调用轮次上限。");
        if (call.name === "web_search") {
          const query = call.input?.query;
          if (typeof query !== "string" || !query.trim() || query.length > 2000) throw new Error("搜索词无效。");
          result = await sdk.search.query(query);
        } else if (call.name === "subscription_status") result = await sdk.quota.info();
        else throw new Error("工具不在允许范围内。");
        const content = JSON.stringify(result);
        if (content.length > 100000) throw new Error("工具结果超过大小限制。");
        record.status = "complete";
        record.result = content;
        results.push({ type: "tool_result", tool_use_id: call.id, content });
      } catch {
        record.status = "error";
        record.result = "工具执行失败或已达到调用限制。";
        results.push({ type: "tool_result", tool_use_id: call.id, content: record.result, is_error: true });
      }
      emit();
    }
    messages.push({ role: "assistant", content: blocks.filter(Boolean) }, { role: "user", content: results });
    if (round === 3) {
      state.text += "\n工具调用达到轮次上限，请缩小问题范围后重试。";
      emit();
    }
  }
  if (!state.text.trim()) throw new Error("Empty response");
} catch (error) {
  // Never emit provider diagnostics or credentials.
  process.exitCode = [3, 4, 5, 10].includes(error?.exitCode) ? error.exitCode : 1;
}
