/** 手绘检索的共享类型：主线程与 Worker 都只依赖这里。 */

/** 一条笔画：画布 CSS 像素坐标的折线。 */
export type SketchStroke = [number, number][];

/** 同一字形的不同尺寸与填充变体合并后的代表条目。 */
export type SketchMatch = {
  /** `集合:字形`，同字形的不同尺寸共用它。 */
  key: string;
  collection: string;
  /** 代表名称，优先 24 号常规体，缺省时取最短名称。 */
  name: string;
  style: string;
  /** 相似度，0–1。 */
  score: number;
  /** 同字形的全部名称，用于详情里切换尺寸。 */
  variants: string[];
};

export type SketchStyleFilter = "all" | "outline" | "filled";

export type WorkerRequest =
  | { type: "build"; rid: number; collection: string; version: string; pack: ArrayBuffer }
  | { type: "load"; rid: number; collection: string; version: string; index: ArrayBuffer; meta: string }
  | { type: "query"; rid: number; strokes: SketchStroke[]; style: SketchStyleFilter; limit: number }
  | { type: "similar"; rid: number; id: string; style: SketchStyleFilter; limit: number };

export type WorkerResponse =
  | { type: "built"; rid: number; index: ArrayBuffer; meta: string }
  | { type: "loaded"; rid: number }
  | { type: "matches"; rid: number; matches: SketchMatch[]; ms: number }
  | { type: "error"; rid?: number; message: string };

/** 建索引的阶段：导出图标包、光栅化并量化、写缓存。 */
export type SketchPhase = "exporting" | "building" | "caching";

export type SketchProgress = { collection: string; phase: SketchPhase };
