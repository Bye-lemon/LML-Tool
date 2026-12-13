import { countParams, gib, groupDigits } from "@/lib/model-memory-params";
import type { MemoryEstimate } from "@/lib/model-memory";

export interface CalcStep {
  label: string;
  expression: string;
  value: string;
}

export interface Calculation {
  title: string;
  subtitle: string;
  steps: CalcStep[];
  total: string;
  note: string;
  /** Parent key when this card drills into a second-level item. */
  parent?: string;
}

const FLOAT_DTYPES = new Set(["BF16", "F16", "F32", "F64", "FP8", "FP8_E4M3", "FP8_E5M2", "F8_E4M3", "F8_E5M2"]);

/** Quantized labels (Q4_K, IQ2_XS, ...) cannot be turned into params x bytes. */
const isFloatDtype = (dtype: string | undefined) => FLOAT_DTYPES.has((dtype ?? "").toUpperCase());

const dtypeBytes = (dtype: string | undefined): number => {
  const text = (dtype ?? "").toUpperCase();
  if (text.includes("FP8") || text.includes("F8") || text.includes("INT8") || text.includes("I8")) return 1;
  if (text.includes("FP32") || text === "F32") return 4;
  return 2;
};

export function overheadParts(estimate: MemoryEstimate) {
  const oh = estimate.overhead;
  const parts = [
    { key: "overhead:activations", label: "激活", bytes: oh.activations },
    { key: "overhead:graphs", label: "计算图", bytes: oh.graphs },
    { key: "overhead:runtime", label: "运行时预留", bytes: oh.runtime },
  ];
  if (oh.encoder > 0) parts.push({ key: "overhead:encoder", label: "编码器", bytes: oh.encoder });
  return parts.filter((part) => part.bytes > 0);
}

function weightsCalc(estimate: MemoryEstimate, child?: string): Calculation | null {
  const dtypes = estimate.weights.dtypes;
  const tp = estimate.tensorParallel ?? 1;
  if (child) {
    const dtype = dtypes.find((item) => item.dtype === child);
    if (!dtype) return null;
    return {
      title: "权重 · " + dtype.dtype,
      subtitle: gib(dtype.bytes) + " · " + countParams(dtype.parameters) + " 参数",
      steps: [
        isFloatDtype(dtype.dtype)
          ? {
              label: "参数量 × 每元素字节",
              expression: countParams(dtype.parameters) + " × " + dtypeBytes(dtype.dtype) + " B",
              value: gib(dtype.bytes),
            }
          : { label: "量化权重", expression: "按文件实际字节统计", value: gib(dtype.bytes) },
        ...(tp > 1 ? [{ label: "张量并行", expression: "÷ " + tp + " 卡", value: gib(dtype.bytes / tp) }] : []),
      ],
      total: tp > 1 ? gib(dtype.bytes / tp) : gib(dtype.bytes),
      note: "按该精度在文件中的实际字节统计；张量并行时权重均分到每张卡。",
      parent: "weights",
    };
  }
  const steps: CalcStep[] = dtypes.map((dtype) => ({
    label: dtype.dtype,
    expression: isFloatDtype(dtype.dtype)
      ? countParams(dtype.parameters) + " 参数 × " + dtypeBytes(dtype.dtype) + " B"
      : "量化 · 按文件字节",
    value: gib(dtype.bytes),
  }));
  if (tp > 1) {
    const experts = estimate.weights.experts ?? 0;
    const expertBytes = estimate.weights.expertBytes ?? 0;
    if (experts > 1 && expertBytes > 0) {
      const perRank = Math.ceil(experts / tp);
      steps.push({
        label: "专家并行（EP）",
        expression: "每卡 " + perRank + " / " + experts + " 个专家",
        value: gib(expertBytes),
      });
    }
    steps.push({ label: "张量并行", expression: "合计 ÷ " + tp + " 卡", value: gib(estimate.weights.bytes) });
  }
  return {
    title: "权重",
    subtitle: gib(estimate.weights.bytes) + " · " + dtypes.length + " 种精度",
    steps,
    total: gib(estimate.weights.bytes),
    note: "权重按 Safetensors 头部或 GGUF 实际字节汇总；精度转换只作用于浮点张量。",
  };
}

function kvCalc(estimate: MemoryEstimate): Calculation {
  const kv = estimate.kvCache;
  const fullOnly = (kv.otherLayers ?? 0) === 0 && (kv.stateLayers ?? 0) === 0;
  const steps: CalcStep[] = [];
  if (kv.layers) {
    const others = Math.max(0, (kv.otherLayers ?? 0) + (kv.stateLayers ?? 0));
    steps.push({
      label: "层结构",
      expression:
        kv.layers + " 层 · 全注意力 " + (kv.fullLayers ?? kv.layers) + (others > 0 ? " · 其他 " + others : ""),
      value: fullOnly ? "全部按全注意力计" : "混排",
    });
  }
  if (kv.kvHeads && kv.headDim && !estimate.shape?.mlaRank) {
    steps.push({
      label: "每层每 token",
      expression: "2 × " + kv.kvHeads + " 头 × " + kv.headDim + " 维 × " + dtypeBytes(kv.dtype) + " B",
      value: groupDigits(2 * kv.kvHeads * kv.headDim * dtypeBytes(kv.dtype)) + " B",
    });
  }
  if (kv.perTokenBytes) {
    steps.push({
      label: "每 token（已折算）",
      expression: groupDigits(kv.perTokenBytes) + " B × " + groupDigits(kv.tokens) + " × " + kv.batchSize,
      value: gib(kv.bytes),
    });
  }
  if (kv.pageSize) steps.push({ label: "页对齐", expression: kv.pageSize + " tokens", value: "向上取整" });
  return {
    title: "KV 缓存",
    subtitle: gib(kv.bytes) + " · " + kv.dtype,
    steps,
    total: gib(kv.bytes),
    note: kv.slidingWindow
      ? "滑动窗口 " + groupDigits(kv.slidingWindow) + " tokens：只有存活 token 占缓存，因此每 token 字节是折算值。"
      : "全注意力层按上下文线性增长；页对齐会把每层向上取整到分页大小。",
  };
}

function overheadCalc(estimate: MemoryEstimate, child?: string): Calculation | null {
  const oh = estimate.overhead;
  const parts = overheadParts(estimate);
  if (child) {
    const part = parts.find((item) => item.key === child);
    if (!part) return null;
    const detail: Record<string, Calculation> = {
      "overhead:activations": {
        title: "运行时开销 · 激活",
        subtitle: gib(oh.activations) + " · " + (estimate.engine ?? "vLLM"),
        steps: [
          {
            label: "上下文",
            expression: groupDigits(estimate.contextLength) + " tokens",
            value: estimate.engine ?? "vLLM",
          },
          {
            label: "引擎默认并发",
            expression: estimate.engine === "sglang" ? "SGLang 显存档位" : "vLLM 经验模型",
            value: gib(oh.activations),
          },
        ],
        total: gib(oh.activations),
        note: "激活按上下文长度与所选引擎的分段经验模型估算；整段上下文一次性前向的假设，不是分块 prefill 的实测峰值。",
        parent: "overhead",
      },
      "overhead:graphs": {
        title: "运行时开销 · 计算图",
        subtitle: gib(oh.graphs),
        steps: [
          {
            label: "图容量",
            expression: estimate.engine === "sglang" ? "SGLang 图容量" : "vLLM 图容量",
            value: gib(oh.graphs),
          },
        ],
        total: gib(oh.graphs),
        note: "按所选引擎的默认图容量预留，不含实际形状枚举。",
        parent: "overhead",
      },
      "overhead:runtime": {
        title: "运行时开销 · 运行时预留",
        subtitle: gib(oh.runtime),
        steps: [{ label: "预留", expression: "CUDA 上下文 · RoPE 位置表 · 启动余量 · 通信", value: gib(oh.runtime) }],
        total: gib(oh.runtime),
        note: "含 CUDA 上下文、RoPE 位置表、至少 1 GiB 的启动余量，以及张量并行时的 NCCL 缓冲。",
        parent: "overhead",
      },
      "overhead:encoder": {
        title: "运行时开销 · 编码器",
        subtitle: gib(oh.encoder),
        steps: [{ label: "视觉 / 音频塔", expression: "按最大位置数估算", value: gib(oh.encoder) }],
        total: gib(oh.encoder),
        note: "存在 vision_config 或 audio_config 时才计入。",
        parent: "overhead",
      },
    };
    return detail[child] ?? null;
  }
  return {
    title: "运行时开销",
    subtitle: gib(oh.bytes),
    steps: parts.map((part) => ({ label: part.label, expression: "", value: gib(part.bytes) })),
    total: gib(oh.bytes),
    note: "三段按所选引擎的经验模型估算；关闭前缀缓存或开启投机解码会改变激活占用。",
  };
}

/**
 * Turns one composition row — or one of its children — into arithmetic.
 * Every number comes from the estimate itself; nothing is re-derived here.
 */
export function calculationFor(estimate: MemoryEstimate, key: string): Calculation | null {
  const [parent, child] = key.split(":");
  if (parent === "weights") return weightsCalc(estimate, child);
  if (parent === "kv") return kvCalc(estimate);
  if (parent === "overhead") return overheadCalc(estimate, child ? parent + ":" + child : undefined);
  if (parent === "encoder") return overheadCalc(estimate, "overhead:encoder");
  return null;
}
