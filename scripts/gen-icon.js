// 生成合法 icon.ico（32x32 单层）供 tauri-build 使用；Tauri 解析需完整 DIB+像素
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const outDir = path.join(__dirname, "..", "src-tauri", "icons");
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const w = 32;
const h = 32;
const bpp = 32;
const rowBytes = (w * (bpp / 8) + 3) & ~3;
const imageSize = 40 + rowBytes * h; // BITMAPINFOHEADER 40 + 像素
const offset = 6 + 16;

const header = Buffer.from([0, 0, 1, 0, 1, 0]);
const entry = Buffer.alloc(16);
entry.writeUInt8(w, 0);
entry.writeUInt8(h, 1);
entry.writeUInt8(0, 2);
entry.writeUInt8(0, 3);
entry.writeUInt16LE(1, 4);
entry.writeUInt16LE(bpp, 6);
entry.writeUInt32LE(imageSize, 8);
entry.writeUInt32LE(offset, 12);

const dib = Buffer.alloc(40);
dib.writeUInt32LE(40, 0);
dib.writeInt32LE(w, 4);
dib.writeInt32LE(h, 8);
dib.writeUInt16LE(1, 12);
dib.writeUInt16LE(bpp, 14);
dib.writeUInt32LE(0, 16);
dib.writeUInt32LE(rowBytes * h, 20);

const pixels = Buffer.alloc(rowBytes * h);
const ico = Buffer.concat([header, entry, dib, pixels]);
fs.writeFileSync(path.join(outDir, "icon.ico"), ico);
console.log("Created", path.join(outDir, "icon.ico"));
