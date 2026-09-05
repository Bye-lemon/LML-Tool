import { analyzeDatasetComparison, type DatasetComparisonRequest } from "./nlp-dataset-compare";

self.onmessage = (event: MessageEvent<DatasetComparisonRequest>) => {
  try {
    self.postMessage({ report: analyzeDatasetComparison(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
