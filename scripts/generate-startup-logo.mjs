import fs from "node:fs";
import { openSync } from "fontkit";

// Generate outlines only: no Windows font file is shipped with the app.
const font = openSync("C:/Windows/Fonts/segoesc.ttf");
const title = "Level-up My Life Toolkits";
const run = font.layout(title);
const scale = 88 / font.unitsPerEm;
let x = 24;
const glyphs = run.glyphs.map((glyph, index) => {
  const position = run.positions[index];
  const element = `<path d="${glyph.path.toSVG()}" transform="translate(${(x + position.xOffset * scale).toFixed(2)} ${(125 - position.yOffset * scale).toFixed(2)}) scale(${scale} ${-scale})" pathLength="1" style="--delay:${index * 48}ms"/>`;
  x += position.xAdvance * scale;
  return element;
}).join("\n");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(x + 30)} 190" role="img" aria-label="${title}">
<style>
path{fill:#fff;fill-opacity:0;stroke:#fff;stroke-width:14;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1;stroke-dashoffset:1;animation:ink 850ms var(--delay) cubic-bezier(.22,1,.36,1) forwards}
@keyframes ink{0%{stroke-dashoffset:1;fill-opacity:0}65%{fill-opacity:0}100%{stroke-dashoffset:0;fill-opacity:1}}
@media(prefers-reduced-motion:reduce){path{animation:none;stroke-dashoffset:0;fill-opacity:1}}
</style>
${glyphs}
</svg>\n`;
fs.writeFileSync("public/startup-logo.svg", svg);
console.log(`Generated ${Math.ceil(x + 30)} x 190 SVG, ${Buffer.byteLength(svg)} bytes`);
