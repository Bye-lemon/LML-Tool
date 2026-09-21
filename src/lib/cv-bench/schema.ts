import { z } from "zod";

const finite = (min: number, max: number) => z.number().finite().min(min).max(max);
const integer = (min: number, max: number) => finite(min, max).int();
const size = integer(1, 8192);
const byte = integer(0, 255);
const odd = (max: number, min = 1) => integer(min, max).refine((n) => n % 2 === 1, "核尺寸须为奇数");
const base = { id: z.string().min(1).max(128), enabled: z.boolean() };
const shape = z.enum(["rect", "ellipse", "cross"]);
const morph = z.enum(["erode", "dilate", "open", "close", "gradient", "tophat", "blackhat"]);
const hsvRange = z
  .strictObject({
    hmin: integer(0, 180),
    hmax: integer(0, 180),
    smin: byte,
    smax: byte,
    vmin: byte,
    vmax: byte,
  })
  .refine((p) => p.smin <= p.smax && p.vmin <= p.vmax, "S/V 下界不能超过上界");

/** The same contract governs imported recipes, UI execution and Worker messages. */
export const cvOpSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.literal("crop"),
    x: integer(0, 65535),
    y: integer(0, 65535),
    width: size,
    height: size,
  }),
  z.strictObject({ ...base, type: z.literal("grayscale") }),
  z.strictObject({ ...base, type: z.literal("equalize") }),
  z.strictObject({ ...base, type: z.literal("blur"), radius: integer(0, 20) }),
  z.strictObject({ ...base, type: z.literal("hsvInRange"), range: hsvRange }),
  z.strictObject({ ...base, type: z.literal("morphOpen"), kernel: odd(31), iterations: integer(1, 10) }),
  z.strictObject({ ...base, type: z.literal("morphClose"), kernel: odd(31), iterations: integer(1, 10) }),
  z.strictObject({
    ...base,
    type: z.literal("morphology"),
    morph,
    kernelSize: odd(31),
    shape,
    iterations: integer(1, 10),
    binary: z.boolean(),
    binaryThreshold: byte,
  }),
  z.strictObject({
    ...base,
    type: z.literal("filter"),
    kind: z.enum(["box", "gaussian", "median", "bilateral", "unsharp"]),
    radius: integer(0, 12),
    bilateralRadius: integer(1, 8),
    sigmaColor: finite(1, 150),
    sigmaSpace: finite(1, 50),
    amount: finite(0, 5),
    threshold: finite(0, 64),
  }),
  z.strictObject({
    ...base,
    type: z.literal("affineWarp"),
    interp: z.enum(["nearest", "bilinear"]).optional(),
    opaqueBackground: z.boolean().optional(),
    rotationDeg: finite(-180, 180),
    scale: finite(0.05, 8),
    translateX: finite(-4096, 4096),
    translateY: finite(-4096, 4096),
    flipH: z.boolean(),
    flipV: z.boolean(),
    shearX: finite(-2, 2),
    outputMode: z.enum(["fit", "fixed"]),
    outW: size,
    outH: size,
  }),
  z.strictObject({
    ...base,
    type: z.literal("resize"),
    mode: z.enum(["absolute", "scale"]),
    width: size,
    height: size,
    scale: finite(0.05, 8),
    interp: z.enum(["nearest", "bilinear"]),
    keepAspect: z.boolean(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("reshape"),
    mode: z.enum(["reinterpret", "crop", "pad"]),
    width: size,
    height: size,
    fillR: byte,
    fillG: byte,
    fillB: byte,
  }),
  z.strictObject({ ...base, type: z.literal("distanceTransform") }),
  z.strictObject({
    ...base,
    type: z.literal("clahe"),
    clipLimit: finite(1, 100),
    tilesX: integer(1, 32),
    tilesY: integer(1, 32),
  }),
  z.strictObject({ ...base, type: z.literal("gamma"), gamma: finite(0.01, 10) }),
  z
    .strictObject({
      ...base,
      type: z.literal("canny"),
      blurRadius: integer(0, 12),
      t1: byte,
      t2: byte,
      l2gradient: z.boolean().optional(),
    })
    .refine((p) => p.t1 <= p.t2, "Canny 低阈值不能超过高阈值"),
  z.strictObject({
    ...base,
    type: z.literal("threshold"),
    mode: z.enum(["global", "otsu", "adaptive-mean", "adaptive-gaussian"]),
    thresh: byte,
    blockSize: odd(99, 3),
    C: finite(-255, 255),
    invert: z.boolean(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("perspectiveWarp"),
    interp: z.enum(["nearest", "bilinear"]).optional(),
    opaqueBackground: z.boolean().optional(),
    points: z.array(z.strictObject({ x: finite(0, 65535), y: finite(0, 65535) })).length(4),
    outW: size,
    outH: size,
  }),
]);

export const cvPipelineSchema = z
  .strictObject({ version: z.literal(1), ops: z.array(cvOpSchema).max(64) })
  .superRefine((p, ctx) => {
    const ids = new Set<string>();
    p.ops.forEach((op, index) => {
      if (ids.has(op.id)) ctx.addIssue({ code: "custom", path: ["ops", index, "id"], message: "步骤 ID 重复" });
      ids.add(op.id);
    });
  });

export type CvOp = z.infer<typeof cvOpSchema>;
export type CvPipeline = z.infer<typeof cvPipelineSchema>;

export function validatePipeline(raw: unknown): CvPipeline {
  const parsed = cvPipelineSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`管线参数无效（${issue?.path.join(".") || "pipeline"}）：${issue?.message ?? "格式错误"}`);
  }
  return parsed.data;
}
