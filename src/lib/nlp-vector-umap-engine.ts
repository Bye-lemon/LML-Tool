import { UMAP } from "umap-js";
import { normalizedProjectionVector, seededRandom, type Coordinate3 } from "./nlp-vector-projection";

export type UmapParameters = { dimensions: 2 | 3; neighbors: number; minDist: number; epochs: number; seed: number };
export type UmapInput = { key: string; vector: number[] };
export type UmapCoordinate = Coordinate3 & { key: string };
export const DEFAULT_UMAP_PARAMETERS: UmapParameters = {
  dimensions: 2,
  neighbors: 15,
  minDist: 0.1,
  epochs: 300,
  seed: 42,
};

export function cosineProjectionDistance(a: number[], b: number[]): number {
  const dot = a.reduce((sum, v, i) => sum + v * b[i], 0);
  const denominator = Math.hypot(...a) * Math.hypot(...b);
  return denominator ? Math.max(0, Math.min(2, 1 - dot / denominator)) : 1;
}

export class FittedUmapProjection {
  private model: UMAP | null = null;
  private inputDimensions = 0;
  private random = seededRandom(42);
  private params: UmapParameters = DEFAULT_UMAP_PARAMETERS;
  private training = new Map<string, UmapCoordinate>();

  async fit(
    inputs: UmapInput[],
    parameters: UmapParameters,
    progress: (epoch: number, total: number) => void = () => {},
  ) {
    if (inputs.length < 4) throw new Error("UMAP 至少需要 4 条向量；更小的语料库请使用 PCA。");
    if (inputs.length > 2048) throw new Error("UMAP 拟合最多 2048 条抽样向量。");
    // umap-js 1.4.0 transform divides nEpochs by 3 and stops on strict epoch equality.
    // A non-multiple of 3 otherwise never terminates; keep this constraint when changing the UI.
    if (
      ![2, 3].includes(parameters.dimensions) ||
      !Number.isInteger(parameters.neighbors) ||
      parameters.neighbors < 2 ||
      parameters.neighbors >= inputs.length ||
      parameters.neighbors > 100 ||
      !Number.isFinite(parameters.minDist) ||
      parameters.minDist < 0 ||
      parameters.minDist > 1 ||
      !Number.isInteger(parameters.epochs) ||
      parameters.epochs < 60 ||
      parameters.epochs > 999 ||
      parameters.epochs % 3 !== 0 ||
      !Number.isInteger(parameters.seed) ||
      parameters.seed < 0 ||
      parameters.seed > 4294967295
    )
      throw new Error("UMAP 参数无效；近邻数需要小于抽样数量，训练轮数为 60–999 内的 3 的倍数。");
    if (new Set(inputs.map((point) => point.key)).size !== inputs.length) throw new Error("投影样本标识重复。");
    this.inputDimensions = inputs[0].vector.length;
    const vectors = inputs.map((input) => normalizedProjectionVector(input.vector, this.inputDimensions));
    if (vectors.every((row) => row.every((value, index) => Math.abs(value - vectors[0][index]) < 1e-12)))
      throw new Error("所有抽样向量相同，UMAP 无法提供有意义的局部结构。");
    this.params = { ...parameters };
    this.random = seededRandom(parameters.seed);
    this.training.clear();
    const model = new UMAP({
      nComponents: parameters.dimensions,
      nNeighbors: parameters.neighbors,
      minDist: parameters.minDist,
      nEpochs: parameters.epochs,
      random: () => this.random(),
      // Inputs are normalized above; avoid recomputing two norms for every neighbor comparison.
      distanceFn: (a, b) => Math.max(0, Math.min(2, 1 - a.reduce((sum, value, index) => sum + value * b[index], 0))),
    });
    this.model = null;
    const embedding = await model.fitAsync(vectors, (epoch) => {
      progress(epoch, parameters.epochs);
    });
    const points = inputs.map((input, i) => this.coordinate(input.key, embedding[i]));
    points.forEach((point, index) => this.training.set(JSON.stringify(vectors[index]), point));
    this.model = model;
    return points;
  }

  transform(inputs: UmapInput[]): UmapCoordinate[] {
    if (!this.model) throw new Error("UMAP 尚未完成拟合。");
    if (inputs.length > 256) throw new Error("单次最多补投影 256 个命中或查询。");
    return inputs.map((input) => {
      const vector = normalizedProjectionVector(input.vector, this.inputDimensions);
      const key = JSON.stringify(vector);
      const existing = this.training.get(key);
      if (existing) return { ...existing, key: input.key };
      // Reset the transform RNG per vector, so repeated queries do not drift with query order.
      let seed = this.params.seed >>> 0;
      for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619) >>> 0;
      this.random = seededRandom(seed);
      return this.coordinate(input.key, this.model!.transform([vector])[0]);
    });
  }

  private coordinate(key: string, point: number[] | undefined): UmapCoordinate {
    if (!point || point.length !== this.params.dimensions || point.some((value) => !Number.isFinite(value)))
      throw new Error("UMAP 返回了无效坐标，请调整近邻数或检查重复向量。");
    return { key, x: point[0], y: point[1], z: point[2] ?? 0 };
  }
}
