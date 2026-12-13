import fs from "node:fs";
import { openSync } from "fontkit";

// 只提交字形轮廓，不随应用分发任何 Windows 字体文件。
// 托盘图标在运行期按系统小图标尺寸栅格化（src-tauri/src/tray.rs），
// 所以同一份 SVG 在 100%–200% 缩放下都能拿到像素对齐的位图。
const FONT_CANDIDATES = [
  "C:/Windows/Fonts/SegoeIcons.ttf", // Segoe Fluent Icons（Windows 11）
  "C:/Windows/Fonts/segmdl2.ttf", // Segoe MDL2 Assets（Windows 10），手提箱同一码位
];
const CODEPOINT = 0xe821; // Briefcase
const BRAND = "#108078";
const SIZE = 16;
const PADDING = 1;
const OUTPUT = "src-tauri/icons/tray.svg";

const fontPath = FONT_CANDIDATES.find((candidate) => fs.existsSync(candidate));
if (!fontPath) {
  throw new Error("找不到 Segoe Fluent Icons / Segoe MDL2 Assets");
}

const font = openSync(fontPath);
const glyph = font.glyphForCodePoint(CODEPOINT);
const { minX, minY, maxX, maxY } = glyph.path.bbox;
const width = maxX - minX;
const height = maxY - minY;
if (!(width > 0 && height > 0)) {
  throw new Error("手提箱字形为空");
}

// 字形坐标 y 向上、SVG 向下：先缩放再翻转，居中后四周留 PADDING。
const scale = (SIZE - PADDING * 2) / Math.max(width, height);
// 平移取整：100% 缩放下字形边缘正好落在像素边界上，1px 笔画不会被拆成两个半透明像素。
const snap = (value) => Math.floor(value);
const translateX = snap((SIZE - width * scale) / 2 - minX * scale);
const translateY = snap((SIZE + height * scale) / 2 + minY * scale);
// 6 位小数：缩放在 16px 画布上是 1/128 量级，3 位会把 14px 内容放大成 14.34px。
const round = (value) => Number(value.toFixed(6));

const head =
  '<svg xmlns="http://www.w3.org/2000/svg" width="' +
  SIZE +
  '" height="' +
  SIZE +
  '" viewBox="0 0 ' +
  SIZE +
  " " +
  SIZE +
  '">';
const body =
  '  <path fill="' +
  BRAND +
  '" transform="translate(' +
  round(translateX) +
  " " +
  round(translateY) +
  ") scale(" +
  round(scale) +
  " " +
  round(-scale) +
  ')" d="' +
  glyph.path.toSVG() +
  '"/>';
const svg = [head, body, "</svg>", ""].join("\n");

fs.writeFileSync(OUTPUT, svg);
console.log(
  "Generated " +
    OUTPUT +
    " from " +
    fontPath +
    ": " +
    SIZE +
    "x" +
    SIZE +
    ", glyph " +
    round(width) +
    "x" +
    round(height) +
    " units, " +
    Buffer.byteLength(svg) +
    " bytes",
);
