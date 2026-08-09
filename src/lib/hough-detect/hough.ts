import { computeSobel, runCanny } from "@/lib/edge-canny";
import { cloneImageData, luminance } from "@/lib/visual/image-io";
import type { HoughParams } from "./params";
import { parseHoughParamsJson, serializeHoughParams } from "./params";

/** Max edge pixels considered when voting (browser bound). */
const MAX_EDGE_VOTES = 8_000;
/** Cap radius steps for circle search. */
const MAX_RADIUS_STEPS = 48;

export interface HoughLine {
  /** Distance from origin (top-left) in original image pixels. */
  rho: number;
  /** Angle in radians. */
  theta: number;
  votes: number;
  /** Segment endpoints in original image coords. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface HoughCircle {
  x: number;
  y: number;
  r: number;
  votes: number;
}

export interface HoughResult {
  params: HoughParams;
  scale: number;
  workingWidth: number;
  workingHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  lines: HoughLine[];
  circles: HoughCircle[];
}

export interface HoughExportPayload {
  toolId: "hough-detect";
  version: 1;
  params: HoughParams;
  detections: {
    lines: HoughLine[];
    circles: HoughCircle[];
  };
  meta: {
    scale: number;
    workingWidth: number;
    workingHeight: number;
    sourceWidth: number;
    sourceHeight: number;
  };
}

function nearestDownsample(src: ImageData, maxSide: number): { image: ImageData; scale: number } {
  const side = Math.max(src.width, src.height);
  if (side <= maxSide) return { image: src, scale: 1 };
  const scale = maxSide / side;
  const nw = Math.max(1, Math.round(src.width * scale));
  const nh = Math.max(1, Math.round(src.height * scale));
  const out = new ImageData(nw, nh);
  const sd = src.data;
  const od = out.data;
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(src.height - 1, Math.floor(y / scale));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(src.width - 1, Math.floor(x / scale));
      const si = (sy * src.width + sx) * 4;
      const oi = (y * nw + x) * 4;
      od[oi] = sd[si]!;
      od[oi + 1] = sd[si + 1]!;
      od[oi + 2] = sd[si + 2]!;
      od[oi + 3] = 255;
    }
  }
  return { image: out, scale };
}

function edgeMaskFromImageData(edges: ImageData): Uint8Array {
  const mask = new Uint8Array(edges.width * edges.height);
  const d = edges.data;
  for (let j = 0, i = 0; j < mask.length; j++, i += 4) {
    mask[j] = d[i]! > 127 ? 1 : 0;
  }
  return mask;
}

function collectEdgeIndices(mask: Uint8Array): number[] {
  const idx: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) idx.push(i);
  }
  if (idx.length <= MAX_EDGE_VOTES) return idx;
  const step = Math.ceil(idx.length / MAX_EDGE_VOTES);
  const sampled: number[] = [];
  for (let i = 0; i < idx.length; i += step) sampled.push(idx[i]!);
  return sampled;
}

function lineSegmentFromRhoTheta(
  rho: number,
  theta: number,
  w: number,
  h: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const candidates: { x: number; y: number }[] = [];

  if (Math.abs(sin) > 1e-6) {
    const y0 = rho / sin;
    const y1 = (rho - (w - 1) * cos) / sin;
    if (y0 >= 0 && y0 <= h - 1) candidates.push({ x: 0, y: y0 });
    if (y1 >= 0 && y1 <= h - 1) candidates.push({ x: w - 1, y: y1 });
  }
  if (Math.abs(cos) > 1e-6) {
    const x0 = rho / cos;
    const x1 = (rho - (h - 1) * sin) / cos;
    if (x0 >= 0 && x0 <= w - 1) candidates.push({ x: x0, y: 0 });
    if (x1 >= 0 && x1 <= w - 1) candidates.push({ x: x1, y: h - 1 });
  }

  if (candidates.length < 2) {
    return { x1: 0, y1: 0, x2: w - 1, y2: h - 1 };
  }

  let bestA = candidates[0]!;
  let bestB = candidates[1]!;
  let bestD = -1;
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i]!;
      const b = candidates[j]!;
      const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      if (d > bestD) {
        bestD = d;
        bestA = a;
        bestB = b;
      }
    }
  }
  return { x1: bestA.x, y1: bestA.y, x2: bestB.x, y2: bestB.y };
}

function detectLines(mask: Uint8Array, w: number, h: number, params: HoughParams): HoughLine[] {
  const rhoRes = Math.max(1, params.rho);
  const thetaDeg = Math.max(0.5, params.theta);
  const thetaRes = (thetaDeg * Math.PI) / 180;
  const numTheta = Math.max(1, Math.round(Math.PI / thetaRes));
  const maxRho = Math.hypot(w, h);
  const numRho = Math.max(1, Math.ceil((2 * maxRho) / rhoRes) + 1);
  const acc = new Int32Array(numTheta * numRho);
  const edges = collectEdgeIndices(mask);

  const cosTable = new Float32Array(numTheta);
  const sinTable = new Float32Array(numTheta);
  for (let t = 0; t < numTheta; t++) {
    const th = t * thetaRes;
    cosTable[t] = Math.cos(th);
    sinTable[t] = Math.sin(th);
  }

  for (const idx of edges) {
    const x = idx % w;
    const y = (idx / w) | 0;
    for (let t = 0; t < numTheta; t++) {
      const r = x * cosTable[t]! + y * sinTable[t]!;
      const rBin = Math.round(r / rhoRes + numRho / 2);
      if (rBin < 0 || rBin >= numRho) continue;
      acc[t * numRho + rBin]!++;
    }
  }

  type Peak = { t: number; rBin: number; votes: number };
  const peaks: Peak[] = [];
  const thr = Math.max(1, Math.round(params.threshold));

  for (let t = 0; t < numTheta; t++) {
    for (let rBin = 0; rBin < numRho; rBin++) {
      const votes = acc[t * numRho + rBin]!;
      if (votes < thr) continue;
      // 3×3 local max
      let isMax = true;
      for (let dt = -1; dt <= 1 && isMax; dt++) {
        for (let dr = -1; dr <= 1; dr++) {
          if (dt === 0 && dr === 0) continue;
          const tt = t + dt;
          const rr = rBin + dr;
          if (tt < 0 || tt >= numTheta || rr < 0 || rr >= numRho) continue;
          if (acc[tt * numRho + rr]! > votes) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) peaks.push({ t, rBin, votes });
    }
  }

  peaks.sort((a, b) => b.votes - a.votes);
  const maxLines = Math.max(1, Math.round(params.maxLines));
  const out: HoughLine[] = [];
  for (let i = 0; i < peaks.length && out.length < maxLines; i++) {
    const p = peaks[i]!;
    const theta = p.t * thetaRes;
    const rho = (p.rBin - numRho / 2) * rhoRes;
    const seg = lineSegmentFromRhoTheta(rho, theta, w, h);
    out.push({
      rho,
      theta,
      votes: p.votes,
      x1: seg.x1,
      y1: seg.y1,
      x2: seg.x2,
      y2: seg.y2,
    });
  }
  return out;
}

function toGray(img: ImageData): Float32Array {
  const { width: w, height: h, data } = img;
  const gray = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
  }
  return gray;
}

function voteCenter(
  acc: Int32Array,
  aw: number,
  ah: number,
  nR: number,
  cx: number,
  cy: number,
  ri: number,
  dp: number,
) {
  const ax = Math.round(cx / dp);
  const ay = Math.round(cy / dp);
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const xx = ax + dx;
      const yy = ay + dy;
      if (xx < 0 || yy < 0 || xx >= aw || yy >= ah) continue;
      acc[(yy * aw + xx) * nR + ri]!++;
    }
  }
}

/**
 * Simplified gradient Hough circles (educational):
 * edge pixels with strong gradient vote for centers along ±gradient at each radius.
 */
function detectCircles(img: ImageData, mask: Uint8Array, params: HoughParams): HoughCircle[] {
  const w = img.width;
  const h = img.height;
  const dp = Math.max(1, params.dp);
  const aw = Math.max(1, Math.floor(w / dp));
  const ah = Math.max(1, Math.floor(h / dp));
  const minR = Math.max(1, Math.round(params.minRadius));
  let maxR = params.maxRadius > 0 ? Math.round(params.maxRadius) : Math.floor(Math.min(w, h) / 2);
  maxR = Math.max(minR, Math.min(maxR, Math.floor(Math.min(w, h) / 2)));

  const radiusSteps = Math.min(MAX_RADIUS_STEPS, maxR - minR + 1);
  const radiusStep = Math.max(1, Math.ceil((maxR - minR + 1) / radiusSteps));
  const radii: number[] = [];
  for (let r = minR; r <= maxR; r += radiusStep) radii.push(r);

  const { gx, gy, magnitude } = computeSobel(toGray(img), w, h, true);
  const allEdges: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) allEdges.push(i);
  const edges = allEdges.length <= MAX_EDGE_VOTES ? allEdges : collectEdgeIndices(mask);
  const gradThr = Math.max(1, params.param1);
  const acc = new Int32Array(aw * ah * radii.length);

  for (const idx of edges) {
    const mag = magnitude[idx]!;
    if (mag < gradThr) continue;
    const x = idx % w;
    const y = (idx / w) | 0;
    const nx = gx[idx]! / mag;
    const ny = gy[idx]! / mag;
    for (let ri = 0; ri < radii.length; ri++) {
      const r = radii[ri]!;
      for (const sign of [1, -1] as const) {
        voteCenter(acc, aw, ah, radii.length, x + sign * nx * r, y + sign * ny * r, ri, dp);
      }
    }
  }

  const thr = Math.max(1, Math.round(params.param2));
  type Peak = { ax: number; ay: number; ri: number; votes: number };
  const peaks: Peak[] = [];
  for (let ay = 0; ay < ah; ay++) {
    for (let ax = 0; ax < aw; ax++) {
      for (let ri = 0; ri < radii.length; ri++) {
        const votes = acc[(ay * aw + ax) * radii.length + ri]!;
        if (votes < thr) continue;
        let isMax = true;
        for (let dy = -1; dy <= 1 && isMax; dy++) {
          for (let dx = -1; dx <= 1 && isMax; dx++) {
            for (let dr = -1; dr <= 1; dr++) {
              if (dx === 0 && dy === 0 && dr === 0) continue;
              const xx = ax + dx;
              const yy = ay + dy;
              const rr = ri + dr;
              if (xx < 0 || yy < 0 || xx >= aw || yy >= ah || rr < 0 || rr >= radii.length) continue;
              if (acc[(yy * aw + xx) * radii.length + rr]! > votes) {
                isMax = false;
                break;
              }
            }
          }
        }
        if (isMax) peaks.push({ ax, ay, ri, votes });
      }
    }
  }

  peaks.sort((a, b) => b.votes - a.votes);
  const minDist = Math.max(1, params.minDist);
  const minDist2 = minDist * minDist;
  const maxCircles = Math.max(1, Math.round(params.maxCircles));
  const out: HoughCircle[] = [];

  for (const p of peaks) {
    if (out.length >= maxCircles) break;
    const x = p.ax * dp;
    const y = p.ay * dp;
    const r = radii[p.ri]!;
    let ok = true;
    for (const c of out) {
      const d2 = (c.x - x) ** 2 + (c.y - y) ** 2;
      if (d2 < minDist2) {
        ok = false;
        break;
      }
    }
    if (ok) out.push({ x, y, r, votes: p.votes });
  }
  return out;
}

function scaleLines(lines: HoughLine[], invScale: number): HoughLine[] {
  if (invScale === 1) return lines;
  return lines.map((l) => ({
    rho: l.rho * invScale,
    theta: l.theta,
    votes: l.votes,
    x1: l.x1 * invScale,
    y1: l.y1 * invScale,
    x2: l.x2 * invScale,
    y2: l.y2 * invScale,
  }));
}

function scaleCircles(circles: HoughCircle[], invScale: number): HoughCircle[] {
  if (invScale === 1) return circles;
  return circles.map((c) => ({
    x: c.x * invScale,
    y: c.y * invScale,
    r: c.r * invScale,
    votes: c.votes,
  }));
}

/** Run Hough lines or circles on ImageData (downsamples large images). */
export function runHough(source: ImageData, params: HoughParams): HoughResult {
  const p = serializeHoughParams(params);
  const { image: working, scale } = nearestDownsample(source, p.maxSide);
  const invScale = scale === 0 ? 1 : 1 / scale;

  const edges = runCanny(working, {
    blurRadius: p.blurRadius,
    t1: p.t1,
    t2: p.t2,
  });
  const mask = edgeMaskFromImageData(edges);

  let lines: HoughLine[] = [];
  let circles: HoughCircle[] = [];

  if (p.mode === "lines") {
    lines = scaleLines(detectLines(mask, working.width, working.height, p), invScale);
  } else {
    // Scale circle radii into working space for detection.
    const workParams: HoughParams = {
      ...p,
      minRadius: Math.max(1, Math.round(p.minRadius * scale)),
      maxRadius: p.maxRadius > 0 ? Math.max(1, Math.round(p.maxRadius * scale)) : 0,
      minDist: Math.max(1, Math.round(p.minDist * scale)),
    };
    circles = scaleCircles(detectCircles(working, mask, workParams), invScale);
  }

  return {
    params: p,
    scale,
    workingWidth: working.width,
    workingHeight: working.height,
    sourceWidth: source.width,
    sourceHeight: source.height,
    lines,
    circles,
  };
}

function setPixel(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
) {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const i = (y * w + x) * 4;
  data[i] = r;
  data[i + 1] = g;
  data[i + 2] = b;
  data[i + 3] = 255;
}

/** Bresenham line. */
function drawLine(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: [number, number, number],
) {
  let x = Math.round(x0);
  let y = Math.round(y0);
  const xEnd = Math.round(x1);
  const yEnd = Math.round(y1);
  const dx = Math.abs(xEnd - x);
  const dy = Math.abs(yEnd - y);
  const sx = x < xEnd ? 1 : -1;
  const sy = y < yEnd ? 1 : -1;
  let err = dx - dy;
  const [r, g, b] = rgb;
  for (;;) {
    setPixel(data, w, h, x, y, r, g, b);
    if (x === xEnd && y === yEnd) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
}

/** Midpoint circle. */
function drawCircle(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  rgb: [number, number, number],
) {
  const r = Math.max(1, Math.round(radius));
  let x = r;
  let y = 0;
  let err = 1 - x;
  const ox = Math.round(cx);
  const oy = Math.round(cy);
  const [cr, cg, cb] = rgb;
  const plot = (px: number, py: number) => setPixel(data, w, h, px, py, cr, cg, cb);
  while (x >= y) {
    plot(ox + x, oy + y);
    plot(ox + y, oy + x);
    plot(ox - y, oy + x);
    plot(ox - x, oy + y);
    plot(ox - x, oy - y);
    plot(ox - y, oy - x);
    plot(ox + y, oy - x);
    plot(ox + x, oy - y);
    y++;
    if (err < 0) err += 2 * y + 1;
    else {
      x--;
      err += 2 * (y - x) + 1;
    }
  }
  // center crosshair
  setPixel(data, w, h, ox, oy, cr, cg, cb);
  setPixel(data, w, h, ox + 1, oy, cr, cg, cb);
  setPixel(data, w, h, ox - 1, oy, cr, cg, cb);
  setPixel(data, w, h, ox, oy + 1, cr, cg, cb);
  setPixel(data, w, h, ox, oy - 1, cr, cg, cb);
}

export function overlayHoughResult(
  source: ImageData,
  result: HoughResult,
  opts?: { lineRgb?: [number, number, number]; circleRgb?: [number, number, number] },
): ImageData {
  const out = cloneImageData(source);
  const lineRgb = opts?.lineRgb ?? ([0, 220, 120] as [number, number, number]);
  const circleRgb = opts?.circleRgb ?? ([255, 80, 80] as [number, number, number]);
  const { width: w, height: h, data } = out;

  for (const l of result.lines) {
    drawLine(data, w, h, l.x1, l.y1, l.x2, l.y2, lineRgb);
  }
  for (const c of result.circles) {
    drawCircle(data, w, h, c.x, c.y, c.r, circleRgb);
  }
  return out;
}

export function buildHoughExport(result: HoughResult): HoughExportPayload {
  return {
    toolId: "hough-detect",
    version: 1,
    params: result.params,
    detections: {
      lines: result.lines,
      circles: result.circles,
    },
    meta: {
      scale: result.scale,
      workingWidth: result.workingWidth,
      workingHeight: result.workingHeight,
      sourceWidth: result.sourceWidth,
      sourceHeight: result.sourceHeight,
    },
  };
}

export function parseHoughExportJson(raw: unknown): HoughExportPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.toolId !== "hough-detect") return null;
  const params = o.params;
  if (!params || typeof params !== "object") return null;
  const parsed = parseHoughParamsJson(params);
  if (!parsed) return null;
  const detections = o.detections;
  const lines: HoughLine[] = [];
  const circles: HoughCircle[] = [];
  if (detections && typeof detections === "object") {
    const d = detections as Record<string, unknown>;
    if (Array.isArray(d.lines)) {
      for (const item of d.lines) {
        if (!item || typeof item !== "object") continue;
        const l = item as Record<string, unknown>;
        const rho = Number(l.rho);
        const theta = Number(l.theta);
        const votes = Number(l.votes);
        const x1 = Number(l.x1);
        const y1 = Number(l.y1);
        const x2 = Number(l.x2);
        const y2 = Number(l.y2);
        if ([rho, theta, votes, x1, y1, x2, y2].every(Number.isFinite)) {
          lines.push({ rho, theta, votes, x1, y1, x2, y2 });
        }
      }
    }
    if (Array.isArray(d.circles)) {
      for (const item of d.circles) {
        if (!item || typeof item !== "object") continue;
        const c = item as Record<string, unknown>;
        const x = Number(c.x);
        const y = Number(c.y);
        const r = Number(c.r);
        const votes = Number(c.votes);
        if ([x, y, r, votes].every(Number.isFinite)) {
          circles.push({ x, y, r, votes });
        }
      }
    }
  }
  const metaRaw = o.meta && typeof o.meta === "object" ? (o.meta as Record<string, unknown>) : {};
  return {
    toolId: "hough-detect",
    version: 1,
    params: parsed,
    detections: { lines, circles },
    meta: {
      scale: Number(metaRaw.scale ?? 1) || 1,
      workingWidth: Number(metaRaw.workingWidth ?? 0) || 0,
      workingHeight: Number(metaRaw.workingHeight ?? 0) || 0,
      sourceWidth: Number(metaRaw.sourceWidth ?? 0) || 0,
      sourceHeight: Number(metaRaw.sourceHeight ?? 0) || 0,
    },
  };
}
