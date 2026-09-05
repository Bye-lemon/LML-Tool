// Optional real Python renderer check: FONT_LAB_PYTHON=<python> node tests/smoke/font-lab.mjs
// Requires Pillow, fonttools[woff], opencv-python. Artifacts remain under ignored .venv/.
import assert from "node:assert/strict";
import process from "node:process";
import console from "node:console";
import { readFile, mkdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const out = path.join(root, ".venv/font-lab/qa");
const python = process.env.FONT_LAB_PYTHON || path.join(root, ".venv/font-lab/Scripts/python.exe");
await mkdir(out, { recursive: true });
const bundle = path.join(out, "engine.mjs");
await build({
  stdin: {
    contents: 'export * from "./engine.ts"; export * from "./types.ts"; export * from "./export.ts";',
    resolveDir: path.join(root, "src/lib/font-lab"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  outfile: bundle,
});
const {
  loadFont,
  layoutFonts,
  inspectFont,
  DEFAULT_PARAMS,
  ALIGNMENTS,
  buildPillowScript,
  buildFontReport,
  layoutSvg,
} = await import(pathToFileURL(bundle).href);
try {
  const cjkFile = path.join(
    root,
    "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
  );
  const latinFile = path.join(root, "node_modules/@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff2");
  const readFont = async (file) => loadFont(Uint8Array.from(await readFile(file)).buffer, path.basename(file));
  const fonts = { cjk: await readFont(cjkFile), latin: await readFont(latinFile) };
  function check(p, pair, paths, name) {
    const result = layoutFonts(pair, p);
    const info = { cjk: pair.cjk.info, latin: pair.latin.info };
    return { p, pair, paths, name, result, info };
  }
  const jobs = ALIGNMENTS.map(({ id }) =>
    check(
      {
        ...DEFAULT_PARAMS,
        alignment: id,
        latinScale: 1.13,
        latinOffset: -2.5,
        text: "中英 Agjp AV fi，价格 Price ¥128\n引号 ' \\ True False None <tag>",
      },
      fonts,
      { cjk: cjkFile, latin: latinFile },
      id,
    ),
  );
  if (process.platform === "win32") {
    const cjkPath = path.join(process.env.WINDIR || "C:/Windows", "Fonts/msyh.ttc");
    const latinPath = path.join(process.env.WINDIR || "C:/Windows", "Fonts/ariali.ttf");
    try {
      await access(cjkPath);
      await access(latinPath);
      const system = { cjk: await readFont(cjkPath), latin: await readFont(latinPath) };
      if (system.cjk.fonts.length > 1) {
        system.cjk.info = inspectFont(system.cjk.fonts, 1, "msyh.ttc", system.cjk.info.fileSize);
        system.cjk.font = system.cjk.fonts[1];
      }
      jobs.push(
        check(
          {
            ...DEFAULT_PARAMS,
            text: "字体集合 Italic fjAg\n系统字体 glyphs",
            alignment: "ink-center",
            latinScale: 1.27,
          },
          system,
          { cjk: cjkPath, latin: latinPath },
          "windows-ttc-italic",
        ),
      );
    } catch (e) {
      console.log(`Windows font fixture skipped: ${e.message}`);
    }
  }
  for (const job of jobs) {
    const py = path.join(out, `${job.name}.py`),
      png = path.join(out, `${job.name}.png`);
    await writeFile(py, buildPillowScript(job.p, job.info, job.result));
    await writeFile(path.join(out, `${job.name}.svg`), layoutSvg(job.result.adjusted, true, true));
    await writeFile(
      path.join(out, `${job.name}.json`),
      JSON.stringify(buildFontReport(job.p, job.info, job.result), null, 2),
    );
    const args = [py, "--cjk", job.paths.cjk, "--latin", job.paths.latin, "--output", png];
    const run = spawnSync(python, args, {
      encoding: "utf8",
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      timeout: 60000,
    });
    assert.equal(run.status, 0, `${job.name}: ${run.stderr || run.error}`);
    const report = JSON.parse(run.stdout);
    assert.ok(Number.isFinite(report.latin_shift_px));
    if (job.name === "baseline") assert.equal(report.latin_shift_px, job.p.latinOffset);
    for (const r of report.runs) {
      assert.ok(r.bbox.every(Number.isFinite));
      assert.ok(r.bbox[0] + report.origin[0] >= 0);
      assert.ok(r.bbox[1] + report.origin[1] >= 0);
      assert.ok(r.bbox[2] + report.origin[0] <= report.canvas[0]);
      assert.ok(r.bbox[3] + report.origin[1] <= report.canvas[1]);
    }
    const opencv = spawnSync(python, [...args, "--output", path.join(out, `${job.name}-opencv.png`), "--opencv"], {
      encoding: "utf8",
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      timeout: 60000,
    });
    assert.equal(opencv.status, 0, `${job.name} OpenCV: ${opencv.stderr || opencv.error}`);
    console.log(
      `${job.name}: fontkit shift ${job.result.adjusted.latinShift.toFixed(3)} px; Pillow shift ${report.latin_shift_px.toFixed(3)} px; Pillow + OpenCV OK`,
    );
  }
  await writeFile(
    path.join(out, "font-info.json"),
    JSON.stringify({ cjk: fonts.cjk.info, latin: fonts.latin.info }, null, 2),
  );
  const verify = spawnSync(
    python,
    [
      "-c",
      `
import json, sys
from fontTools.ttLib import TTFont
info=json.load(open(sys.argv[1], encoding='utf-8'))
for slot,file in zip(('cjk','latin'),sys.argv[2:]):
    f=TTFont(file); got=info[slot]; os2=f['OS/2']
    assert got['characterCount']==len([cp for cp,g in f.getBestCmap().items() if f.getGlyphID(g)!=0])
    assert got['glyphCount']==f['maxp'].numGlyphs
    assert got['unitsPerEm']==f['head'].unitsPerEm
    assert got['metrics']['typo']=={'ascent':os2.sTypoAscender,'descent':os2.sTypoDescender,'lineGap':os2.sTypoLineGap}
    assert got['metrics']['win']=={'ascent':os2.usWinAscent,'descent':-os2.usWinDescent,'lineGap':0}
print('FontTools independently verified cmap, maxp, UPM, Typo and Win metrics')
`,
      path.join(out, "font-info.json"),
      cjkFile,
      latinFile,
    ],
    { encoding: "utf8" },
  );
  assert.equal(verify.status, 0, verify.stderr);
  console.log(verify.stdout.trim());
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
