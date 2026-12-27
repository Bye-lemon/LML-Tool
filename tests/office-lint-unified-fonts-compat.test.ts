import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { RULE_BY_ID, lintOfficeFile } from "@/lib/office-lint/engine";

const SOURCE_ROOT = path.join(process.cwd(), "src");
const OFFICE_LINT_DIR = path.join(SOURCE_ROOT, "lib", "office-lint");
const PAGE_FILE = path.join(SOURCE_ROOT, "pages", "DocLintPage.tsx");
const COMPONENT_DIR = path.join(SOURCE_ROOT, "components", "office-lint");

const BASELINE_DEPENDENCIES = [
  "@codemirror/language",
  "@codemirror/legacy-modes",
  "@dnd-kit/core",
  "@dnd-kit/modifiers",
  "@dnd-kit/sortable",
  "@dnd-kit/utilities",
  "@eslint-community/regexpp",
  "@fontsource/geist-mono",
  "@fontsource/geist-sans",
  "@fontsource/noto-sans-sc",
  "@huggingface/transformers",
  "@lezer/highlight",
  "@tanstack/charts",
  "@tanstack/highlight",
  "@tanstack/pacer",
  "@tanstack/react-form",
  "@tanstack/react-hotkeys",
  "@tanstack/react-query",
  "@tanstack/react-store",
  "@tanstack/react-table",
  "@tanstack/react-virtual",
  "@tauri-apps/api",
  "@tauri-apps/plugin-autostart",
  "@tauri-apps/plugin-dialog",
  "@tauri-apps/plugin-notification",
  "@techstark/opencv-js",
  "@ui-sdk/core",
  "@ui-sdk/react",
  "@uiw/react-codemirror",
  "class-variance-authority",
  "clsx",
  "d3-shape",
  "diff",
  "dompurify",
  "exifr",
  "fontkit",
  "hyparquet",
  "hyparquet-compressors",
  "konva",
  "marked",
  "motion",
  "onnxruntime-web",
  "page-agent",
  "pdf-lib",
  "pdfjs-dist",
  "pele",
  "react",
  "react-dom",
  "react-konva",
  "react-router-dom",
  "sketch-svg-match",
  "smol-toml",
  "tailwind-merge",
  "umap-js",
  "zod",
] as const;

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, found);
    else if (/\.(ts|tsx)$/.test(entry.name)) found.push(full);
  }
  return found;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

async function pdfWithStandardHelvetica(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  page.drawText("Hello PDF", { x: 40, y: 780, size: 12, font });
  return pdf.save();
}

describe("AC-06 兼容与回归", () => {
  it("AC-06 四个字体规则元数据保持不变", () => {
    const expected = [
      { id: "docx-font-family", label: "字体规范", format: "docx" },
      { id: "xlsx-font-family", label: "字体规范", format: "xlsx" },
      { id: "pptx-font-family", label: "字体规范", format: "pptx" },
      { id: "pptx-theme-font", label: "主题字体", format: "pptx" },
    ] as const;
    for (const meta of expected) {
      const rule = RULE_BY_ID.get(meta.id);
      expect(rule, meta.id).toBeDefined();
      expect(rule).toMatchObject({
        id: meta.id,
        label: meta.label,
        category: "format",
        format: meta.format,
        fixable: true,
        defaultOn: true,
      });
    }
  });

  it("AC-06 PDF 规则不读统一字体配置：带/不带自定义 fonts 的 pdf-embedded-fonts 结果一致", async () => {
    const bytes = await pdfWithStandardHelvetica();
    const baseline = await lintOfficeFile(bytes, "sample.pdf", ["pdf-embedded-fonts"]);
    const customized = await lintOfficeFile(bytes, "sample.pdf", ["pdf-embedded-fonts"], {
      fonts: { latin: "Calibri", cjk: "思源黑体" },
    });
    expect(baseline.issues.length).toBeGreaterThan(0);
    expect(customized.issues).toEqual(baseline.issues);
    expect(baseline.issues[0].message).toContain("Helvetica");
  });

  it("AC-06 不新增运行时第三方依赖", () => {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual([...BASELINE_DEPENDENCIES].sort());
  });

  it("AC-06 页面与 office-lint 源码不读取字体文件、不做安装校验或字体嵌入", () => {
    const files = [...walk(OFFICE_LINT_DIR), PAGE_FILE, ...(fs.existsSync(COMPONENT_DIR) ? walk(COMPONENT_DIR) : [])];
    const forbidden =
      /readPathBytes|readFontPath|pickFontFile|readFileSync|font-lab\/io|FontLabClient|@\/lib\/font-lab|@\/lib\/native-file-io|\bfontkit\b|\bopentype\b|embedFont|subsetFont/;
    const offending = files.filter((file) => forbidden.test(stripComments(fs.readFileSync(file, "utf8"))));
    expect(offending.map((file) => path.relative(process.cwd(), file).replace(/\\/g, "/"))).toEqual([]);
  });
});
