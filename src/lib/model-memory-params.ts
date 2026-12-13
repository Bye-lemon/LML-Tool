/** Shared contract for every numeric parameter of the memory estimator. */

export const GIB = 1024 ** 3;

export const gib = (bytes: number) => (bytes / GIB).toFixed(2) + " GiB";

export function countParams(value: number): string {
  if (value >= 1e12) return (value / 1e12).toFixed(2) + "T";
  if (value >= 1e9) return (value / 1e9).toFixed(2) + "B";
  if (value >= 1e6) return (value / 1e6).toFixed(2) + "M";
  if (value >= 1e3) return (value / 1e3).toFixed(2) + "K";
  return String(value);
}

export const groupDigits = (value: number): string => value.toLocaleString("zh-CN", { maximumFractionDigits: 0 });

export type ParamScale = "linear" | "log";

export type ParamKey = "context" | "batch" | "batchedTokens" | "speculative" | "gpu" | "tensorParallel";

export interface MemoryParam {
  key: ParamKey;
  label: string;
  unit: string;
  /** Hard lower bound shared by the slider and the input. */
  min: number;
  /** Hard upper bound shared by the slider and the input. */
  max: number;
  step: number;
  /** Wide ranges use a logarithmic track so 512 and 131,072 both stay reachable. */
  scale: ParamScale;
  /** Value used when the field is empty. */
  fallback: number;
  /** Quick chips; unrelated to the bounds. */
  presets?: number[];
}

export type MemoryParams = Record<ParamKey, MemoryParam>;

/** The context ceiling follows the checkpoint when it declares one. */
export function memoryParams(contextMax: number): MemoryParams {
  const ceiling = Math.max(512, Math.round(contextMax));
  return {
    context: {
      key: "context",
      label: "上下文长度",
      unit: "tokens",
      min: 512,
      max: ceiling,
      step: 512,
      scale: "log",
      fallback: ceiling,
    },
    batch: { key: "batch", label: "批大小", unit: "seq", min: 1, max: 256, step: 1, scale: "log", fallback: 1 },
    batchedTokens: {
      key: "batchedTokens",
      label: "训批 token",
      unit: "tokens",
      min: 256,
      max: 131072,
      step: 256,
      scale: "log",
      fallback: 8192,
    },
    speculative: {
      key: "speculative",
      label: "投机解码",
      unit: "个",
      min: 0,
      max: 16,
      step: 1,
      scale: "linear",
      fallback: 0,
    },
    gpu: {
      key: "gpu",
      label: "GPU 显存",
      unit: "GiB",
      min: 8,
      max: 4096,
      step: 8,
      scale: "log",
      fallback: 80,
      presets: [24, 48, 80, 141, 192],
    },
    tensorParallel: {
      key: "tensorParallel",
      label: "张量并行",
      unit: "卡",
      min: 1,
      max: 64,
      step: 1,
      scale: "linear",
      fallback: 1,
      presets: [1, 2, 4, 8],
    },
  };
}

export function clampParam(param: MemoryParam, value: number): number {
  const stepped = Math.round((value - param.min) / param.step) * param.step + param.min;
  const bounded = Math.min(param.max, Math.max(param.min, stepped));
  return Number(bounded.toFixed(6));
}

/** Track position in 0..1000, so a log slider keeps integer precision. */
export function positionOf(param: MemoryParam, value: number): number {
  const clamped = clampParam(param, value);
  if (param.max <= param.min) return 0;
  if (param.scale === "log" && param.min > 0) {
    const ratio = Math.log(clamped / param.min) / Math.log(param.max / param.min);
    return Math.round(Math.min(1, Math.max(0, ratio)) * 1000);
  }
  return Math.round(((clamped - param.min) / (param.max - param.min)) * 1000);
}

export function valueAtPosition(param: MemoryParam, position: number): number {
  const ratio = Math.min(1, Math.max(0, position / 1000));
  if (param.scale === "log" && param.min > 0) {
    return clampParam(param, param.min * Math.pow(param.max / param.min, ratio));
  }
  return clampParam(param, param.min + (param.max - param.min) * ratio);
}

/**
 * Parses typed text: an empty string follows the default, 32K / 512K are
 * expanded, and anything else outside the contract returns null so the field
 * can refuse it instead of silently submitting zero.
 */
/** Expands "32K" / "1.5M" and returns the number, without applying the bounds. */
export function parseParamNumber(raw: string): number | null {
  const text = raw.trim().replace(/[,\s]/g, "");
  if (text === "") return null;
  const suffixed = /^(\d+(?:\.\d+)?)([kKmM])$/.exec(text);
  const value = suffixed ? Number(suffixed[1]) * (suffixed[2].toLowerCase() === "m" ? 1_000_000 : 1024) : Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * What a form field means at submit time: empty follows the default (undefined),
 * text that is not a number is invalid (null), anything else is clamped to the bounds.
 */
export function readParamInput(param: MemoryParam, raw: string): number | undefined | null {
  if (raw.trim() === "") return undefined;
  const value = parseParamNumber(raw);
  if (value === null) return null;
  return clampParam(param, value);
}

export function parseParamText(raw: string, param: MemoryParam): number | null {
  if (raw.trim() === "") return param.fallback;
  const value = parseParamNumber(raw);
  if (value === null || value < param.min) return null;
  return clampParam(param, value);
}
