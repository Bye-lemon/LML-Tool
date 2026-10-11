import { describe, expect, it } from "vitest";
import { pcmWave, spokenText } from "../src/lib/voice-recording";
describe("MMX voice conversion", () => {
  it("encodes mono signed PCM with bounded samples and a valid WAV header", async () => {
    const blob = pcmWave(new Float32Array([-2, 0, 2]), 16000);
    const buffer = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(blob);
    });
    const view = new DataView(buffer);
    expect(blob.type).toBe("audio/wav");
    expect(view.byteLength).toBe(50);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(40, true)).toBe(6);
    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(46, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(32767);
  });
  it("reads prose while excluding code and image URLs", () => {
    expect(spokenText("## 发布\n**检查** [文档](https://example.com)\n```js\nsecretCode()\n```\n![图](x)")).toBe(
      "发布\n检查 文档",
    );
  });
});
