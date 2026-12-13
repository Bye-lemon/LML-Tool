/**
 * Cursor choreography inspired by Swarm (https://califa.github.io/swarm-site/) by Joel Califa
 * and swarm-cursors (https://github.com/DhvanilPatel/swarm-cursors) by Dhvanil Patel.
 * This is an independent Canvas implementation; no source code was copied.
 */
import { clamp, type SwarmBlueprint, type SwarmLayer, type SwarmTextLayer } from "./blueprint";
import {
  createPalette,
  drawMeasureBadge,
  paintBox,
  paintBoxPlaceholder,
  paintCursor,
  paintLine,
  paintMedia,
  paintMediaPlaceholder,
  paintText,
  paintTextPlaceholder,
  paintTextProgress,
  type SwarmPalette,
} from "./paint";

export type SwarmPhase = "intro" | "build" | "done";

const MEMBERS = [
  { name: "箭头", color: "#5b8def" },
  { name: "十字", color: "#f2994a" },
  { name: "钢笔", color: "#57b894" },
  { name: "尺子", color: "#a06ee1" },
  { name: "选区", color: "#ef6461" },
  { name: "图层", color: "#2bb8c4" },
  { name: "网格", color: "#e26d9c" },
  { name: "像素", color: "#e8b53a" },
  { name: "蒙版", color: "#8d9aa8" },
  { name: "矢量", color: "#3fae9a" },
];

export function swarmCursorCount(width: number, height: number): number {
  return clamp(Math.round(Math.sqrt((Math.max(1, width) * Math.max(1, height)) / 18000)), 8, MEMBERS.length);
}

type Stage = "travel" | "press" | "draft" | "type" | "reveal" | "settle";

interface ActiveTask {
  layer: number;
  stage: Stage;
  stageTime: number;
  stageDuration: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  typed: number;
  totalChars: number;
  draftDuration: number;
  typeDuration: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

interface SwarmCursor {
  name: string;
  color: string;
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  angle: number;
  radius: number;
  spin: number;
  labelAlpha: number;
  pressed: number;
  task: ActiveTask | null;
}

export interface SwarmEngineOptions {
  canvas: HTMLCanvasElement;
  blueprint: SwarmBlueprint;
  speed?: number;
  onPhase?: (phase: SwarmPhase) => void;
  onProgress?: (done: number, total: number) => void;
  onError?: (error: unknown) => void;
}

function easeOutCubic(value: number): number {
  return 1 - Math.pow(1 - value, 3);
}

function easeInOutQuad(value: number): number {
  return value < 0.5 ? 2 * value * value : 1 - Math.pow(-2 * value + 2, 2) / 2;
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function backgroundCss(blueprint: SwarmBlueprint, alpha = 1): string {
  const { r, g, b, a } = blueprint.background;
  return "rgba(" + Math.round(r) + ", " + Math.round(g) + ", " + Math.round(b) + ", " + clamp(a * alpha, 0, 1) + ")";
}

/** Short labels still need a visible typing beat; long paragraphs cap out. */
export function swarmTypeDuration(charCount: number): number {
  return clamp(0.3 + Math.max(1, charCount) / 50, 0.35, 1.7);
}

export class SwarmEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly view: CanvasRenderingContext2D;
  private readonly baseCanvas: HTMLCanvasElement;
  private readonly base: CanvasRenderingContext2D;
  private readonly topCanvas: HTMLCanvasElement;
  private readonly top: CanvasRenderingContext2D;
  private readonly blueprint: SwarmBlueprint;
  private readonly palette: SwarmPalette;
  private readonly width: number;
  private readonly height: number;
  private readonly dpr: number;
  private readonly layers: SwarmLayer[];
  private readonly children: number[][];
  private readonly roots: number[];
  private readonly cursors: SwarmCursor[];
  private readonly onPhase?: (phase: SwarmPhase) => void;
  private readonly onProgress?: (done: number, total: number) => void;
  private readonly onError?: (error: unknown) => void;

  private phase: SwarmPhase = "intro";
  private phaseTime = 0;
  private clock = 0;
  private speed: number;
  private ready: number[] = [];
  private done: Uint8Array;
  private doneCount = 0;
  private lastPercent = -1;
  private raf = 0;
  private lastTime = 0;
  private pointer = { x: 0, y: 0, seen: false };
  private disposed = false;

  constructor(options: SwarmEngineOptions) {
    this.canvas = options.canvas;
    this.blueprint = options.blueprint;
    this.palette = createPalette(options.blueprint.theme);
    this.onPhase = options.onPhase;
    this.onProgress = options.onProgress;
    this.onError = options.onError;
    this.speed = clamp(options.speed ?? 2, 0.5, 4);
    this.layers = options.blueprint.layers;
    this.width = options.blueprint.width;
    this.height = options.blueprint.height;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    const view = this.canvas.getContext("2d");
    if (!view) throw new Error("Canvas 2D unavailable");
    this.view = view;
    this.baseCanvas = createCanvas(this.width * this.dpr, this.height * this.dpr);
    const base = this.baseCanvas.getContext("2d");
    if (!base) throw new Error("Canvas 2D unavailable");
    this.base = base;
    this.topCanvas = createCanvas(this.width * this.dpr, this.height * this.dpr);
    const top = this.topCanvas.getContext("2d");
    if (!top) throw new Error("Canvas 2D unavailable");
    this.top = top;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.view.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.base.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.top.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.children = this.layers.map(() => []);
    this.roots = [];
    this.layers.forEach((layer) => {
      if (layer.parent === null || layer.parent < 0 || layer.parent >= this.layers.length) this.roots.push(layer.id);
      else this.children[layer.parent].push(layer.id);
    });
    this.done = new Uint8Array(this.layers.length);
    this.pointer = { x: this.width * 0.5, y: this.height * 0.55, seen: false };
    const count = swarmCursorCount(this.width, this.height);
    this.cursors = MEMBERS.slice(0, count).map((member, index) => {
      const angle = (index / count) * Math.PI * 2;
      const radius = 46 + (index % 4) * 13;
      return {
        name: member.name,
        color: member.color,
        x: this.blueprint.orbit.x + Math.cos(angle) * radius,
        y: this.blueprint.orbit.y + Math.sin(angle) * radius,
        lastX: this.blueprint.orbit.x,
        lastY: this.blueprint.orbit.y,
        angle,
        radius,
        spin: (index % 2 === 0 ? 1 : -1) * (0.7 + (index % 3) * 0.22),
        labelAlpha: 0,
        pressed: 0,
        task: null,
      };
    });
    this.ready = this.roots.slice();
    this.resetCanvas();
  }

  start(): void {
    if (this.disposed) return;
    window.addEventListener("pointermove", this.handlePointer, { passive: true });
    this.lastTime = performance.now();
    this.emitPhase();
    this.emitProgress();
    this.raf = window.requestAnimationFrame(this.tick);
  }

  replay(): void {
    if (this.disposed) return;
    this.phase = "intro";
    this.phaseTime = 0;
    this.clock = 0;
    this.done = new Uint8Array(this.layers.length);
    this.doneCount = 0;
    this.lastPercent = -1;
    this.ready = this.roots.slice();
    this.resetCanvas();
    this.cursors.forEach((cursor, index) => {
      const angle = (index / this.cursors.length) * Math.PI * 2;
      cursor.angle = angle;
      cursor.x = this.blueprint.orbit.x + Math.cos(angle) * 40;
      cursor.y = this.blueprint.orbit.y + Math.sin(angle) * 40;
      cursor.lastX = cursor.x;
      cursor.lastY = cursor.y;
      cursor.labelAlpha = 0;
      cursor.pressed = 0;
      cursor.task = null;
    });
    this.emitPhase();
    this.emitProgress();
  }

  setSpeed(value: number): void {
    this.speed = clamp(value, 0.5, 4);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.cancelAnimationFrame(this.raf);
    window.removeEventListener("pointermove", this.handlePointer);
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  private resetCanvas(): void {
    for (const [canvas, context] of [
      [this.baseCanvas, this.base],
      [this.topCanvas, this.top],
    ] as const) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      context.globalAlpha = 1;
    }
    this.view.setTransform(1, 0, 0, 1, 0, 0);
    this.view.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.view.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.view.fillStyle = backgroundCss(this.blueprint);
    this.view.fillRect(0, 0, this.width, this.height);
  }

  private emitPhase(): void {
    this.onPhase?.(this.phase);
  }

  private emitProgress(): void {
    const total = this.layers.length;
    const percent = total === 0 ? 100 : Math.floor((this.doneCount / total) * 100);
    if (percent === this.lastPercent) return;
    this.lastPercent = percent;
    this.onProgress?.(this.doneCount, total);
  }

  private handlePointer = (event: PointerEvent): void => {
    this.pointer = { x: event.clientX, y: event.clientY, seen: true };
  };

  private tick = (now: number): void => {
    if (this.disposed) return;
    try {
      const deltaMs = Math.min(64, Math.max(0, now - this.lastTime));
      this.lastTime = now;
      const dt = (deltaMs / 1000) * this.speed;
      if (this.phase !== "done") this.clock += dt;
      this.update(dt);
      this.draw();
      this.raf = window.requestAnimationFrame(this.tick);
    } catch (error) {
      this.dispose();
      this.onError?.(error);
    }
  };

  private update(dt: number): void {
    this.phaseTime += dt;
    if (this.phase === "intro") {
      this.updateIntro(dt);
      if (this.phaseTime >= 0.95) {
        this.phase = "build";
        this.phaseTime = 0;
        this.emitPhase();
      }
      return;
    }
    if (this.phase === "done") {
      this.updateOutro(dt);
      return;
    }
    for (const cursor of this.cursors) {
      const task = cursor.task;
      if (task) {
        this.advanceTask(cursor, task, dt);
        continue;
      }
      if (!this.assignTask(cursor)) this.drift(cursor, dt);
    }
    this.separate();
    if (this.doneCount >= this.layers.length) {
      this.phase = "done";
      this.phaseTime = 0;
      this.emitPhase();
      this.emitProgress();
      return;
    }
  }

  private updateIntro(dt: number): void {
    for (const cursor of this.cursors) {
      cursor.angle += cursor.spin * dt * 2.2;
      const radius = cursor.radius + Math.sin(this.clock * 2 + cursor.radius) * 6;
      const targetX = this.blueprint.orbit.x + Math.cos(cursor.angle) * radius;
      const targetY = this.blueprint.orbit.y + Math.sin(cursor.angle) * radius * 0.72;
      cursor.lastX = cursor.x;
      cursor.lastY = cursor.y;
      cursor.x = lerp(cursor.x, targetX, Math.min(1, dt * 6));
      cursor.y = lerp(cursor.y, targetY, Math.min(1, dt * 6));
      cursor.labelAlpha = Math.min(1, cursor.labelAlpha + dt * 3);
    }
    this.separate();
  }

  private updateOutro(dt: number): void {
    const centerX = this.pointer.x;
    const centerY = this.pointer.y;
    for (const cursor of this.cursors) {
      cursor.angle += cursor.spin * dt * 0.9;
      const radius = cursor.radius * 0.55;
      const targetX = centerX + Math.cos(cursor.angle) * radius;
      const targetY = centerY + Math.sin(cursor.angle) * radius * 0.8;
      cursor.lastX = cursor.x;
      cursor.lastY = cursor.y;
      cursor.x = lerp(cursor.x, targetX, Math.min(1, dt * 3.4));
      cursor.y = lerp(cursor.y, targetY, Math.min(1, dt * 3.4));
      cursor.labelAlpha = Math.min(1, cursor.labelAlpha + dt * 3);
    }
    this.separate();
  }

  private separate(): void {
    for (let i = 0; i < this.cursors.length; i += 1) {
      for (let j = i + 1; j < this.cursors.length; j += 1) {
        const a = this.cursors[i];
        const b = this.cursors[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy) || 1;
        if (distance > 46) continue;
        const push = ((46 - distance) / 46) * 0.6;
        const nx = dx / distance;
        const ny = dy / distance;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }

  private drift(cursor: SwarmCursor, dt: number): void {
    const targetX = this.pointer.seen ? this.pointer.x : this.width * 0.5;
    const targetY = this.pointer.seen ? this.pointer.y : this.height * 0.5;
    cursor.angle += cursor.spin * dt * 0.7;
    const homeX = targetX + Math.cos(cursor.angle + cursor.radius) * 150;
    const homeY = targetY + Math.sin(cursor.angle + cursor.radius) * 110;
    cursor.lastX = cursor.x;
    cursor.lastY = cursor.y;
    cursor.x = lerp(cursor.x, homeX, Math.min(1, dt * 0.9));
    cursor.y = lerp(cursor.y, homeY, Math.min(1, dt * 0.9));
    cursor.labelAlpha = Math.max(0, cursor.labelAlpha - dt * 1.6);
  }

  private startPoint(layer: SwarmLayer): { x: number; y: number } {
    if (layer.kind === "line") {
      const horizontal = layer.rect.w >= layer.rect.h;
      return horizontal
        ? { x: layer.rect.x, y: layer.rect.y + layer.rect.h / 2 }
        : { x: layer.rect.x + layer.rect.w / 2, y: layer.rect.y };
    }
    if (layer.kind === "text") {
      return { x: layer.rect.x, y: layer.rect.y + layer.rect.h / 2 };
    }
    return { x: layer.rect.x, y: layer.rect.y };
  }

  private endPoint(layer: SwarmLayer): { x: number; y: number } {
    if (layer.kind === "line") {
      const horizontal = layer.rect.w >= layer.rect.h;
      return horizontal
        ? { x: layer.rect.x + layer.rect.w, y: layer.rect.y + layer.rect.h / 2 }
        : { x: layer.rect.x + layer.rect.w / 2, y: layer.rect.y + layer.rect.h };
    }
    if (layer.kind === "text") {
      return { x: layer.rect.x + layer.rect.w, y: layer.rect.y + layer.rect.h / 2 };
    }
    return { x: layer.rect.x + layer.rect.w, y: layer.rect.y + layer.rect.h };
  }

  private assignTask(cursor: SwarmCursor): boolean {
    if (this.ready.length === 0) return false;
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let index = 0; index < this.ready.length; index += 1) {
      const layer = this.layers[this.ready[index]];
      const centerX = layer.rect.x + layer.rect.w / 2;
      const centerY = layer.rect.y + layer.rect.h / 2;
      const distance = Math.hypot(centerX - cursor.x, centerY - cursor.y);
      const score = distance + (layer.rect.y / Math.max(1, this.height)) * 220 + layer.depth * 2;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    if (bestIndex < 0) return false;
    const layerId = this.ready.splice(bestIndex, 1)[0];
    const layer = this.layers[layerId];
    const start = this.startPoint(layer);
    const end = this.endPoint(layer);
    const travel = clamp(Math.hypot(start.x - cursor.x, start.y - cursor.y) / 1600, 0.06, 0.4);
    const area = layer.rect.w * layer.rect.h;
    let draftDuration = 0.16 + clamp(Math.sqrt(area) / 900, 0, 0.24);
    let typeDuration = 0.26;
    if (layer.kind === "text") {
      draftDuration = 0.12;
      typeDuration = swarmTypeDuration(layer.text.length);
      if (layer.glyph) typeDuration = 0.08;
    }
    cursor.task = {
      layer: layerId,
      stage: "travel",
      stageTime: 0,
      stageDuration: travel,
      fromX: cursor.x,
      fromY: cursor.y,
      toX: start.x,
      toY: start.y,
      typed: 0,
      totalChars: layer.kind === "text" ? layer.text.length : 0,
      draftDuration,
      typeDuration,
      startX: start.x,
      startY: start.y,
      endX: end.x,
      endY: end.y,
    };
    return true;
  }

  private advanceTask(cursor: SwarmCursor, task: ActiveTask, dt: number): void {
    task.stageTime += dt;
    const progress = task.stageDuration > 0 ? clamp(task.stageTime / task.stageDuration, 0, 1) : 1;
    const layer = this.layers[task.layer];
    switch (task.stage) {
      case "travel": {
        const eased = easeOutCubic(progress);
        cursor.x = lerp(task.fromX, task.toX, eased);
        cursor.y = lerp(task.fromY, task.toY, eased);
        cursor.labelAlpha = Math.min(1, cursor.labelAlpha + dt * 4);
        if (progress >= 1) {
          cursor.x = task.toX;
          cursor.y = task.toY;
          task.stage = "press";
          task.stageTime = 0;
          task.stageDuration = 0.05;
          cursor.pressed = 1;
        }
        return;
      }
      case "press": {
        cursor.pressed = Math.max(0, 1 - progress * 1.6);
        if (progress >= 1) {
          task.stage = "draft";
          task.stageTime = 0;
          task.stageDuration = task.draftDuration;
          task.fromX = task.startX;
          task.fromY = task.startY;
          task.toX = task.endX;
          task.toY = task.endY;
        }
        return;
      }
      case "draft": {
        const eased = easeInOutQuad(progress);
        cursor.x = lerp(task.fromX, task.toX, eased);
        cursor.y = lerp(task.fromY, task.toY, eased);
        if (progress >= 1) {
          if (layer.kind === "box") {
            task.stage = "settle";
            task.stageTime = 0;
            task.stageDuration = 0.16;
          } else if (layer.kind === "text" && !layer.glyph) {
            task.stage = "type";
            task.stageTime = 0;
            task.stageDuration = task.typeDuration;
          } else if (layer.kind === "media") {
            task.stage = "reveal";
            task.stageTime = 0;
            task.stageDuration = 0.28;
          } else {
            this.finishTask(cursor);
            return;
          }
        }
        return;
      }
      case "type": {
        task.typed = Math.round(progress * task.totalChars);
        const text = layer as SwarmTextLayer;
        const lineCount = Math.max(1, text.lines.length);
        const position = clamp(progress, 0, 1) * lineCount;
        const lineIndex = Math.min(lineCount - 1, Math.floor(position));
        const line = text.lines[lineIndex] ?? text.rect;
        cursor.x = line.x + line.w * clamp(position - lineIndex, 0, 1);
        cursor.y = line.y + line.h / 2;
        if (progress >= 1) this.finishTask(cursor);
        return;
      }
      case "reveal": {
        if (progress >= 1) this.finishTask(cursor);
        return;
      }
      case "settle": {
        if (progress >= 1) this.finishTask(cursor);
        return;
      }
      default:
        this.finishTask(cursor);
    }
  }

  private finishTask(cursor: SwarmCursor): void {
    const task = cursor.task;
    if (!task) return;
    cursor.task = null;
    cursor.pressed = 0;
    const layer = this.layers[task.layer];
    this.stamp(layer);
    if (!this.done[layer.id]) {
      this.done[layer.id] = 1;
      this.doneCount += 1;
      for (const child of this.children[layer.id]) {
        if (!this.done[child] && !this.ready.includes(child)) this.ready.push(child);
      }
    }
    this.emitProgress();
  }

  private stamp(layer: SwarmLayer): void {
    if (layer.kind === "box") paintBox(this.base, layer);
    else if (layer.kind === "line") paintLine(this.base, layer, 1);
    else if (layer.kind === "text") paintText(this.top, layer);
    else paintMedia(this.top, layer, 1);
  }

  private draw(): void {
    const ctx = this.view;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = backgroundCss(this.blueprint);
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.drawImage(this.baseCanvas, 0, 0, this.width, this.height);
    for (const cursor of this.cursors) {
      if (cursor.task) this.drawTaskUnderlay(ctx, cursor);
    }
    ctx.drawImage(this.topCanvas, 0, 0, this.width, this.height);
    for (const cursor of this.cursors) {
      if (cursor.task) this.drawTaskOverlay(ctx, cursor);
    }
    for (const cursor of this.cursors) {
      paintCursor(ctx, {
        x: cursor.x,
        y: cursor.y,
        color: cursor.color,
        label: cursor.name,
        labelAlpha: cursor.labelAlpha,
        pressed: cursor.pressed,
      });
    }
    ctx.restore();
  }

  private taskProgress(cursor: SwarmCursor): number {
    const task = cursor.task;
    if (!task) return 0;
    return task.stageDuration > 0 ? clamp(task.stageTime / task.stageDuration, 0, 1) : 1;
  }

  private drawTaskUnderlay(ctx: CanvasRenderingContext2D, cursor: SwarmCursor): void {
    const task = cursor.task;
    if (!task) return;
    const layer = this.layers[task.layer];
    if (layer.kind === "box" && task.stage === "settle") {
      paintBox(ctx, layer, easeOutCubic(this.taskProgress(cursor)));
    }
  }

  private drawTaskOverlay(ctx: CanvasRenderingContext2D, cursor: SwarmCursor): void {
    const task = cursor.task;
    if (!task) return;
    const layer = this.layers[task.layer];
    const progress = this.taskProgress(cursor);
    if (layer.kind === "box") {
      if (task.stage === "draft") {
        paintBoxPlaceholder(ctx, layer, progress, this.palette);
        drawMeasureBadge(ctx, layer.rect, this.palette, Math.min(1, progress * 2));
      }
      return;
    }
    if (layer.kind === "text") {
      if (task.stage === "draft") paintTextPlaceholder(ctx, layer, progress, this.palette);
      else if (task.stage === "type")
        paintTextProgress(ctx, layer, task.typed, Math.floor(this.clock * 2.4) % 2 === 0, this.palette);
      return;
    }
    if (layer.kind === "media") {
      if (task.stage === "draft") {
        paintMediaPlaceholder(ctx, layer, progress, this.palette);
        drawMeasureBadge(ctx, layer.rect, this.palette, Math.min(1, progress * 2));
      } else if (task.stage === "reveal") {
        paintMediaPlaceholder(ctx, layer, 1, this.palette);
        paintMedia(ctx, layer, easeOutCubic(progress), 1);
      }
      return;
    }
    if (task.stage === "draft") {
      paintLine(ctx, layer, progress);
      ctx.save();
      ctx.fillStyle = cursor.color;
      ctx.beginPath();
      ctx.arc(task.startX, task.startY, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}
