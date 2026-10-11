// @vitest-environment node
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";
test("MMX bridge preserves thinking, executes search, and returns results to the model", () => {
  const dir = mkdtempSync(join(tmpdir(), "mmx-bridge-test-"));
  try {
    const sdk = join(dir, "sdk.mjs");
    const trace = join(dir, "trace.json");
    const input = join(dir, "input.json");
    writeFileSync(
      sdk,
      `import { writeFileSync } from 'node:fs';
      export class MiniMaxSDK {
        count = 0;
        search = { query: async q => ({ query: q, organic: [{ title: 'Official', link: 'https://example.com' }] }) };
        text = { chatStream: async function* (request) {
          if (this.count++ === 0) {
            yield { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } };
            yield { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先核对资料' } };
            yield { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call1', name: 'web_search', input: {} } };
            yield { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query":"MiniMax"}' } };
          } else {
            writeFileSync(${JSON.stringify(trace)}, JSON.stringify(request));
            yield { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } };
            yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '已核对。' } };
          }
        }.bind(this) };
      }`,
    );
    writeFileSync(
      input,
      JSON.stringify({
        messages: [{ role: "user", content: "查询" }],
        toolsEnabled: true,
        model: "MiniMax-M3",
        maxTokens: 100,
        temperature: 1,
      }),
    );
    const result = spawnSync(process.execPath, [resolve("src-tauri/src/commands/minimax_bridge.mjs"), sdk, input], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0);
    const frames = result.stdout.trim().split("\n").map(JSON.parse);
    const last = frames.at(-1);
    assert.equal(last.reasoning, "先核对资料");
    assert.equal(last.text, "已核对。");
    assert.equal(last.tools[0].status, "complete");
    assert.deepEqual(last.tools[0].args, { query: "MiniMax" });
    const request = JSON.parse(readFileSync(trace, "utf8"));
    assert.equal(request.messages.at(-1).content[0].tool_use_id, "call1");
    assert.match(request.messages.at(-1).content[0].content, /Official/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
