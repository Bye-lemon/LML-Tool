import { computeTextMetrics, type TextMetricRequest } from "./nlp-text-metrics";
self.onmessage = (event: MessageEvent<TextMetricRequest>) => {
  try {
    self.postMessage({ report: computeTextMetrics(event.data) });
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : String(cause) });
  }
};
