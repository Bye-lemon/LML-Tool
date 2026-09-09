import { FittedUmapProjection, type UmapInput, type UmapParameters } from "./nlp-vector-umap-engine";

const engine = new FittedUmapProjection();
let fitting = false;
self.onmessage = async (
  event: MessageEvent<{ id: number; type: "fit" | "transform"; inputs: UmapInput[]; parameters: UmapParameters }>,
) => {
  const { id, type, inputs, parameters } = event.data;
  try {
    if (fitting) throw new Error("UMAP 正在拟合，请等待或取消当前任务。");
    if (type === "fit") {
      fitting = true;
      try {
        const points = await engine.fit(inputs, parameters, (epoch, total) =>
          self.postMessage({ id, type: "progress", epoch, total }),
        );
        self.postMessage({ id, type: "result", points });
      } finally {
        fitting = false;
      }
    } else if (type === "transform") self.postMessage({ id, type: "result", points: engine.transform(inputs) });
    else throw new Error("未知投影请求。");
  } catch (error) {
    self.postMessage({ id, type: "error", error: error instanceof Error ? error.message : String(error) });
  }
};
