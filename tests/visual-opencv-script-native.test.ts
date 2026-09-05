import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { CvOp, CvPipeline, FilterOp, ResizeOp, ReshapeOp, ThresholdOp } from "../src/lib/cv-bench/ops";
import { buildCvBenchOpenCvScript } from "../src/lib/cv-bench/opencv-script";

const base = { id: "fixture", enabled: true };
const resize: ResizeOp = {
  ...base,
  type: "resize",
  mode: "absolute",
  width: 9,
  height: 7,
  scale: 0.5,
  interp: "bilinear",
  keepAspect: true,
};
const reshape: ReshapeOp = {
  ...base,
  type: "reshape",
  mode: "crop",
  width: 6,
  height: 4,
  fillR: 11,
  fillG: 22,
  fillB: 33,
};
const filter: FilterOp = {
  ...base,
  type: "filter",
  kind: "unsharp",
  radius: 2,
  bilateralRadius: 3,
  sigmaColor: 23,
  sigmaSpace: 17,
  amount: 0.7,
  threshold: 5.5,
};
const threshold: ThresholdOp = {
  ...base,
  type: "threshold",
  mode: "global",
  thresh: 127,
  blockSize: 7,
  C: -2.5,
  invert: true,
};
const cases: [CvOp, string][] = [
  [{ ...base, type: "crop", x: 1, y: 2, width: 3, height: 4 }, "crop origin"],
  [{ ...base, type: "grayscale" }, "_with_alpha(_gray(img), img)"],
  [{ ...base, type: "equalize" }, "cv2.equalizeHist(lightness)"],
  [{ ...base, type: "blur", radius: 2 }, "cv2.blur"],
  [
    { ...base, type: "hsvInRange", range: { hmin: 170, hmax: 10, smin: 100, smax: 255, vmin: 40, vmax: 255 } },
    "cv2.bitwise_or",
  ],
  [{ ...base, type: "morphOpen", kernel: 3, iterations: 2 }, "cv2.MORPH_OPEN"],
  [{ ...base, type: "morphClose", kernel: 5, iterations: 1 }, "cv2.MORPH_CLOSE"],
  [
    {
      ...base,
      type: "morphology",
      morph: "blackhat",
      kernelSize: 5,
      iterations: 2,
      shape: "ellipse",
      binary: false,
      binaryThreshold: 127,
    },
    "cv2.MORPH_BLACKHAT",
  ],
  [filter, "cv2.addWeighted"],
  [
    {
      ...base,
      type: "affineWarp",
      rotationDeg: 35,
      scale: 1.2,
      translateX: 3,
      translateY: -2,
      flipH: true,
      flipV: false,
      shearX: 0.4,
      outputMode: "fit",
      outW: 20,
      outH: 12,
      opaqueBackground: true,
      interp: "nearest",
    },
    "cv2.warpAffine",
  ],
  [resize, "img = _resize_bgra"],
  [reshape, "img = _reshape_bgra"],
  [{ ...base, type: "distanceTransform" }, "cv2.DIST_MASK_PRECISE"],
  [{ ...base, type: "clahe", clipLimit: 2, tilesX: 3, tilesY: 5 }, "cv2.createCLAHE"],
  [{ ...base, type: "gamma", gamma: 2 }, "cv2.LUT"],
  [{ ...base, type: "canny", blurRadius: 1, t1: 40, t2: 120, l2gradient: true }, "apertureSize=3, L2gradient=True"],
  [threshold, "cv2.THRESH_BINARY_INV"],
  [
    {
      ...base,
      type: "perspectiveWarp",
      points: [
        { x: 1, y: 1 },
        { x: 7, y: 1 },
        { x: 7, y: 5 },
        { x: 1, y: 5 },
      ],
      outW: 6,
      outH: 4,
      opaqueBackground: true,
      interp: "nearest",
    },
    "cv2.warpPerspective",
  ],
];

function script(...ops: CvOp[]): string {
  const pipeline: CvPipeline = { version: 1, ops: ops.map((op, index) => ({ ...op, id: `op-${index}` })) };
  return buildCvBenchOpenCvScript(pipeline);
}

function body(text: string): string {
  return text.slice(text.indexOf("def main()"));
}

const variants: CvOp[] = [
  ...(["box", "gaussian", "median", "bilateral", "unsharp"] as const).map((kind) => ({ ...filter, kind })),
  { ...filter, radius: 0 },
  { ...filter, amount: 0 },
  { ...filter, threshold: 0 },
  ...(["global", "otsu", "adaptive-mean", "adaptive-gaussian"] as const).map((mode) => ({ ...threshold, mode })),
  { ...resize, mode: "scale", interp: "nearest" },
  { ...resize, keepAspect: false },
  { ...reshape, mode: "pad" },
  { ...reshape, mode: "reinterpret" },
  {
    ...base,
    type: "morphology",
    morph: "erode",
    kernelSize: 3,
    iterations: 1,
    shape: "cross",
    binary: true,
    binaryThreshold: 127,
  },
  { ...base, type: "canny", blurRadius: 0, t1: 40, t2: 120 },
];

describe("native OpenCV pipeline Python export", () => {
  it.each(cases)("emits an executable branch for $type", (op, expected) => {
    const text = script(op);
    expect(body(text)).toContain(expected);
    expect(body(text)).toContain(`# 1. ${op.type}`);
    expect(text).not.toMatch(/unsupported op|unknown filter/);
  });

  it("covers all 18 types in order and skips disabled operations", () => {
    expect(new Set(cases.map(([op]) => op.type)).size).toBe(18);
    const text = body(script(...cases.map(([op]) => op), { ...base, type: "gamma", gamma: 3, enabled: false }));
    expect([...text.matchAll(/# \d+\. (\w+)/g)].map((match) => match[1])).toEqual(cases.map(([op]) => op.type));
    expect(text).not.toContain("inv_gamma = 1.0 / 3");
  });

  it("normalizes input to BGRA8 and keeps source alpha separate from color algorithms", () => {
    const text = script({ ...base, type: "grayscale" });
    expect(text).toContain("cv2.IMREAD_UNCHANGED");
    expect(text).toContain("image.dtype != np.uint8");
    expect(text).toContain("cv2.COLOR_GRAY2BGRA");
    expect(text).toContain("cv2.COLOR_BGR2BGRA");
    expect(text).toContain("cv2.merge([b, g, r, source[:, :, 3]])");
    expect(text).toContain("if not cv2.imwrite");
    expect(text).toContain("not guaranteed bit-exact");
    expect(text).not.toContain("cv2.IMREAD_COLOR");
  });

  it("uses Lab L, rounded gamma LUT and precise distance without implicit Otsu", () => {
    const tonal = script(
      ...cases
        .filter(([op]) => ["equalize", "clahe", "gamma", "distanceTransform"].includes(op.type))
        .map(([op]) => op),
    );
    expect(tonal).toContain("cv2.COLOR_BGR2LAB");
    expect(tonal).not.toContain("YCrCb");
    expect(tonal).toContain("** inv_gamma + 0.5).astype(np.uint8)");
    expect(tonal).toContain("cv2.NORM_MINMAX, dtype=cv2.CV_8U");
    expect(tonal).not.toContain("THRESH_OTSU");
    expect(tonal).not.toContain("dist.astype");
  });

  it("uses native saturated unsharp arithmetic and a per-channel fractional threshold", () => {
    const text = body(script(filter));
    expect(text).toContain("cv2.addWeighted(color, 1.7, blurred, -0.7, 0)");
    expect(text).toContain("np.full_like(difference, 6)");
    expect(text).toContain("cv2.compare(difference, cutoff, cv2.CMP_GE)");
    expect(text).toContain("cv2.copyTo(filtered, mask, color.copy())");
    expect(text).toContain("sigmaX=0, sigmaY=0, borderType=cv2.BORDER_REPLICATE");
    expect(text).not.toContain("convertScaleAbs");
    expect(text).not.toContain("astype(np.uint8)");
  });

  it("retains opaque mask outputs and the explicit morphology border", () => {
    for (const [op] of cases.filter(([op]) =>
      ["hsvInRange", "morphOpen", "morphClose", "morphology", "threshold", "distanceTransform", "canny"].includes(
        op.type,
      ),
    )) {
      expect(body(script(op))).toContain("img = _opaque(");
    }
    const grayMorph = cases.find(([op]) => op.type === "morphology")![0];
    expect(body(script(grayMorph))).not.toContain("cv2.threshold");
    expect(body(script(grayMorph))).toContain("borderType=cv2.BORDER_CONSTANT, borderValue=0");
  });

  it("keeps half-up output sizing, four-channel layout and explicit geometry boundaries", () => {
    const text = script(
      ...cases
        .filter(([op]) => ["resize", "reshape", "affineWarp", "perspectiveWarp"].includes(op.type))
        .map(([op]) => op),
    );
    expect(text).toContain("int(np.floor(value + 0.5))");
    expect(text).toContain("reshape(th, tw, 4).copy()");
    expect(text).toContain("value=(0, 0, 0, 255)");
    expect(text).toContain("borderValue=(0, 0, 0, 255)");
    expect(text).toContain("img[:, :, 3] = 255");
    expect(text).toContain("abs(cv2.determinant(M)) < 1e-12");
    expect(text).toContain("_validate_quad(img, src)");
  });
});

// The repo does not require a system Python installation for ordinary unit tests.
// Set LML_TOOL_PYTHON to enable the real Python parser and NumPy layout checks.
const python = process.env.LML_TOOL_PYTHON;
describe.skipIf(!python)("exported Python syntax and helper layout (no cv2 numeric claim)", () => {
  it("computes rounded gamma LUT entries with actual NumPy", () => {
    const program = String.raw`import ast,json,sys,numpy as np
tree=ast.parse(json.load(sys.stdin))
main=next(node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='main')
assignments=[node for node in main.body if isinstance(node,ast.Assign) and any(isinstance(target,ast.Name) and target.id in ('inv_gamma','table') for target in node.targets)]
ns={'np':np};exec(compile(ast.Module(body=assignments,type_ignores=[]),'exported gamma LUT','exec'),ns)
table=ns['table']
assert table.dtype == np.uint8 and table.shape == (256,)
assert table[[0,8,32,64,128,255]].tolist() == [0,45,90,128,181,255]
print('rounded gamma LUT passed')`;
    const result = spawnSync(python!, ["-c", program], {
      input: JSON.stringify(script({ ...base, type: "gamma", gamma: 2 })),
      encoding: "utf8",
    });
    expect(result.status, result.stderr || String(result.error ?? "")).toBe(0);
    expect(result.stdout).toContain("rounded gamma LUT passed");
  });

  it("parses every operation and variant with the actual Python AST parser", () => {
    const scripts = [
      script(),
      script(...cases.map(([op]) => op)),
      ...cases.map(([op]) => script(op)),
      ...variants.map((op) => script(op)),
    ];
    const result = spawnSync(
      python!,
      [
        "-c",
        "import ast,json,sys\nscripts=json.load(sys.stdin)\nfor code in scripts: ast.parse(code)\nprint(len(scripts))",
      ],
      { input: JSON.stringify(scripts), encoding: "utf8" },
    );
    expect(result.status, result.stderr || String(result.error ?? "")).toBe(0);
    expect(Number(result.stdout.trim())).toBe(scripts.length);
  });

  it("checks half-up dimensions, odd crop/pad offsets and alpha layout using NumPy with a cv2 boundary stub", () => {
    const program = String.raw`import json,sys,types,numpy as np
code=json.load(sys.stdin)
cv=types.ModuleType('cv2');sys.modules['cv2']=cv
cv.BORDER_CONSTANT=0;cv.BORDER_ISOLATED=16
calls=[]
def border(src,top,bottom,left,right,mode,value):
    assert mode == 16
    out=np.full((src.shape[0]+top+bottom,src.shape[1]+left+right,4),value,dtype=np.uint8)
    out[top:top+src.shape[0],left:left+src.shape[1]]=src
    return out
def resize(src,size,interpolation):
    calls.append((size,interpolation))
    return np.full((size[1],size[0],4),[1,2,3,37],dtype=np.uint8)
cv.copyMakeBorder=border;cv.resize=resize
ns={'__name__':'layout_test'};exec(code,ns)
source=np.zeros((3,5,4),dtype=np.uint8)
source[:,:,0]=np.arange(5);source[:,:,3]=np.arange(15).reshape(3,5)
out=ns['_resize_bgra'](source,'scale',1,1,0.5,False,9)
assert calls[-1] == ((3,2),9) and out.shape == (2,3,4)
out=ns['_resize_bgra'](source,'absolute',8,8,1,True,7)
assert calls[-1] == ((8,5),7) and out.shape == (8,8,4)
assert np.all(out[0,:,3] == 255) and np.all(out[1:6,:,3] == 37) and np.all(out[6:,:,3] == 255)
crop=ns['_reshape_bgra'](source,'crop',4,3,(33,22,11,255))
pad=ns['_reshape_bgra'](source,'pad',4,3,(33,22,11,255))
assert np.array_equal(crop,source[:,:4]) and np.array_equal(pad,source[:,1:])
larger=ns['_reshape_bgra'](source,'crop',8,6,(33,22,11,255))
assert larger.shape == (6,8,4) and np.array_equal(larger[1:4,1:6],source)
assert larger[0,0].tolist() == [33,22,11,255]
reinterpreted=ns['_reshape_bgra'](source,'reinterpret',3,5,(0,0,0,255))
assert reinterpreted.shape == (5,3,4) and np.array_equal(reinterpreted.ravel(),source.ravel())
assert not np.shares_memory(reinterpreted,source)
try: ns['_reshape_bgra'](source,'reinterpret',3,3,(0,0,0,255));raise AssertionError('accepted bad reshape')
except ValueError: pass
try: ns['_check_size'](32768,32768);raise AssertionError('accepted oversized image')
except ValueError: pass
print('numpy layout checks passed; cv2 numeric algorithms not exercised')`;
    const result = spawnSync(python!, ["-c", program], { input: JSON.stringify(script()), encoding: "utf8" });
    expect(result.status, result.stderr || String(result.error ?? "")).toBe(0);
    expect(result.stdout).toContain("numpy layout checks passed");
  });
});
