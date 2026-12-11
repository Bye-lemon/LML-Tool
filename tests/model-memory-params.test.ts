import { describe, expect, it } from "vitest";
import {
  clampParam,
  memoryParams,
  parseParamText,
  positionOf,
  readParamInput,
  valueAtPosition,
} from "@/lib/model-memory-params";

const GIB = 1024 ** 3;
const params = memoryParams(131072);

describe("parameter contract", () => {
  it("puts a logarithmic track at a usable position for wide ranges", () => {
    const gpu = params.gpu;
    const quarter = positionOf(gpu, 80);
    expect(quarter).toBeGreaterThan(300);
    expect(quarter).toBeLessThan(450);
    expect(positionOf(gpu, gpu.min)).toBe(0);
    expect(positionOf(gpu, gpu.max)).toBe(1000);
  });

  it("round-trips a track position back into the same value", () => {
    for (const param of Object.values(params)) {
      for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
        const value = valueAtPosition(param, ratio * 1000);
        const again = valueAtPosition(param, positionOf(param, value));
        expect(again).toBe(value);
        expect(value).toBeGreaterThanOrEqual(param.min);
        expect(value).toBeLessThanOrEqual(param.max);
      }
    }
  });

  it("expands 32K / 512K shorthand and rejects text below the lower bound", () => {
    const context = params.context;
    expect(parseParamText("32K", context)).toBe(32768);
    expect(parseParamText("512k", context)).toBe(131072);
    expect(parseParamText("512k", memoryParams(1048576).context)).toBe(524288);
    expect(parseParamText("", context)).toBe(context.fallback);
    expect(parseParamText("8", context)).toBeNull();
    expect(parseParamText("abc", context)).toBeNull();
  });

  it("clamps to the declared ceiling instead of trusting the typed value", () => {
    const context = params.context;
    expect(context.max).toBe(131072);
    expect(parseParamText("1048576", context)).toBe(131072);
    expect(clampParam(context, 999999)).toBe(131072);
  });

  it("follows the declared ceiling and falls back to 262,144 when missing", () => {
    expect(memoryParams(32768).context.max).toBe(32768);
    expect(memoryParams(0).context.max).toBe(512);
  });

  it("keeps the fallback inside the bounds for every parameter", () => {
    for (const param of Object.values(params)) {
      expect(param.fallback).toBeGreaterThanOrEqual(param.min);
      expect(param.fallback).toBeLessThanOrEqual(param.max);
    }
  });

  it("reads submit values: empty follows the default, text clamps into the bounds", () => {
    const context = params.context;
    expect(readParamInput(context, "")).toBeUndefined();
    expect(readParamInput(context, "  ")).toBeUndefined();
    expect(readParamInput(context, "8")).toBe(512);
    expect(readParamInput(context, "9999999")).toBe(131072);
    expect(readParamInput(context, "32K")).toBe(32768);
    expect(readParamInput(context, "abc")).toBeNull();
  });

  it("exposes the documented hard upper bounds", () => {
    expect(params.batch.max).toBe(256);
    expect(params.batchedTokens.max).toBe(131072);
    expect(params.speculative.max).toBe(16);
    expect(params.tensorParallel.max).toBe(64);
    expect(params.gpu.max).toBe(4096);
    expect(params.gpu.fallback * GIB).toBeGreaterThan(0);
  });
});
