import { parseRegexStructure } from "./nlp-pattern-ast";
import type { PatternWorkerRequest } from "./nlp-pattern-client";
self.onmessage = (event: MessageEvent<PatternWorkerRequest>) => {
  try {
    const message = event.data;
    self.postMessage({
      result: parseRegexStructure(message.source, message.flags),
    });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
