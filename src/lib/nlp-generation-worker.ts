/// <reference lib="webworker" />
import { evaluateGeneration, type GenerationPair, type GenerationSettings } from "./nlp-generation-metrics";
self.onmessage = (event: MessageEvent<{ pairs: GenerationPair[]; settings: GenerationSettings }>) => {
  try {
    self.postMessage({
      result: evaluateGeneration(event.data.pairs, event.data.settings, (done) => self.postMessage({ done })),
    });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
