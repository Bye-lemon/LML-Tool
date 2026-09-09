import { describe, expect, it } from "vitest";
import {
  DEFAULT_ENVELOPE_VERSION,
  defaultEnvelopeFilename,
  isEnvelope,
  makeEnvelope,
  parseEnvelope,
  prepareEnvelopeSave,
  serializeEnvelope,
} from "../src/lib/visual/export-schema";

describe("visual export envelope", () => {
  it("makeEnvelope / parseEnvelope round-trip", () => {
    const params = { hmin: 0, hmax: 34, smin: 42, smax: 255, vmin: 38, vmax: 255 };
    const env = makeEnvelope("hsv-threshold", params);
    expect(env.version).toBe(DEFAULT_ENVELOPE_VERSION);
    expect(isEnvelope(env)).toBe(true);

    const text = serializeEnvelope(env);
    expect(text).toContain("\n");
    const parsed = parseEnvelope(text);
    expect(parsed).toEqual(env);
    expect(parseEnvelope(JSON.parse(text))).toEqual(env);
  });

  it("accepts explicit version and rejects invalid envelopes", () => {
    expect(makeEnvelope("edge-canny", { t1: 1 }, 2).version).toBe(2);
    expect(parseEnvelope(null)).toBeNull();
    expect(parseEnvelope("{")).toBeNull();
    expect(parseEnvelope({ toolId: "", version: 1, params: {} })).toBeNull();
    expect(parseEnvelope({ toolId: "x", version: "1", params: {} })).toBeNull();
    expect(isEnvelope({ toolId: "x", version: 1 })).toBe(false);
  });

  it("prepareEnvelopeSave yields pretty JSON + suggested name", () => {
    const env = makeEnvelope("morphology", { op: "open", kernel: 3 });
    const { text, suggestedName } = prepareEnvelopeSave(env);
    expect(suggestedName).toBe(defaultEnvelopeFilename("morphology"));
    expect(suggestedName.endsWith(".json")).toBe(true);
    expect(parseEnvelope(text)?.toolId).toBe("morphology");
  });
});
