import { analyzeUnicodeDataset } from "./nlp-unicode-dataset";
self.onmessage = (event) => {
  try {
    self.postMessage({ result: analyzeUnicodeDataset(event.data.records, event.data.manifest) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
