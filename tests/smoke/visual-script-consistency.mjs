// Run: node tests/smoke/visual-script-consistency.mjs <python-with-numpy>
// Evaluates generated Python math using a small cv2 I/O stub; no images/files are written.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import process from "node:process";
import ts from "typescript";

const cache = new Map();
function load(filename) {
  let file = path.resolve(filename);
  if (!path.extname(file)) file = fs.existsSync(`${file}.ts`) ? `${file}.ts` : path.join(file, "index.ts");
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const localRequire = (specifier) => {
    if (specifier.startsWith("@/")) return load(path.join(process.cwd(), "src", specifier.slice(2)));
    if (specifier.startsWith(".")) return load(path.join(path.dirname(file), specifier));
    throw new Error(`Unexpected dependency: ${specifier}`);
  };
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`, { filename: file })(
    localRequire,
    module,
    module.exports,
  );
  return module.exports;
}

const affine = load("src/lib/affine-warp/opencv-script");
const matrix = load("src/lib/affine-warp/matrix");
const color = load("src/lib/color-lab/opencv-script");
const hsv = load("src/lib/hsv-threshold/opencv-script");
const blob = load("src/lib/blob-lab/opencv-script");
const morph = load("src/lib/morphology/opencv-script");
const base = {
  rotationDeg: 0,
  scale: 1,
  translateX: 0,
  translateY: 0,
  flipH: false,
  flipV: false,
  shearX: 0,
  outputMode: "fixed",
  outW: 10,
  outH: 8,
};
const cases = [
  base,
  { ...base, rotationDeg: 90 },
  { ...base, rotationDeg: 35, shearX: 0.4, flipH: true, scale: 1.4, translateX: 3, translateY: -2 },
].map((params) => ({
  kind: "affine",
  code: affine.buildAffineWarpOpenCvScript(params),
  matrix: matrix.buildAffineMatrix(params, 10, 8),
}));
cases.push({
  kind: "brightness",
  code: color.buildColorLabOpenCvScript({ viewMode: "enhance", enhance: "brightness", brightness: -50, contrast: 1 }),
});
cases.push({
  kind: "hsv",
  code: hsv.buildHsvThresholdOpenCvScript({ hmin: 170, hmax: 10, smin: 20, smax: 255, vmin: 20, vmax: 255 }),
});
cases.push({
  kind: "syntax",
  code: blob.buildBlobLabOpenCvScript({
    mode: "otsu",
    thresh: 127,
    invert: false,
    minArea: 1,
    maxArea: 0,
    minCircularity: 0,
    maxCircularity: 1,
  }),
});
cases.push({
  kind: "syntax",
  code: morph.buildMorphologyOpenCvScript({
    op: "open",
    shape: "cross",
    kernelSize: 3,
    iterations: 2,
    binary: false,
    binaryThreshold: 127,
  }),
});

const python = String.raw`import ast,json,sys,types,numpy as np
cases=json.load(sys.stdin)
cv=types.ModuleType('cv2');sys.modules['cv2']=cv
for key in ['IMREAD_COLOR','IMREAD_UNCHANGED','INTER_LINEAR','BORDER_CONSTANT','COLOR_BGR2HSV']:setattr(cv,key,0)
captured={}
cv.imread=lambda *args:np.full((8,10,3),20,dtype=np.uint8)
cv.imwrite=lambda path,out:captured.update(out=out) or True
def warp(img,M,size,**kwargs):captured['matrix']=M;return img
cv.warpAffine=warp
cv.cvtColor=lambda *args:np.array([[[179,255,255],[90,255,255]]],dtype=np.uint8)
cv.inRange=lambda img,lower,upper:np.all((img>=lower)&(img<=upper),axis=2).astype(np.uint8)*255
cv.bitwise_or=np.bitwise_or
for case in cases:
 ast.parse(case['code'])
 if case['kind']=='syntax':continue
 ns={'__name__':'test'};exec(case['code'],ns);ns['main']()
 if case['kind']=='affine':assert np.allclose(captured['matrix'].reshape(-1),case['matrix'],atol=1e-10)
 if case['kind']=='brightness':assert np.all(captured['out']==0)
 if case['kind']=='hsv':assert captured['out'].tolist()==[[255,0]]
print(json.dumps({'python_syntax_cases':len(cases),'affine_matrices_matched':3,'negative_brightness':'passed','wrapped_hsv':'passed'}))`;
const result = spawnSync(process.argv[2] ?? "python", ["-c", python], {
  input: JSON.stringify(cases),
  encoding: "utf8",
  env: { ...process.env, PYTHONIOENCODING: "utf-8" },
});
process.stdout.write(result.stdout ?? "");
if (result.error || result.status !== 0) {
  process.stderr.write(result.stderr || String(result.error));
  process.exit(result.status || 1);
}
