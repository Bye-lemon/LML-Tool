import { extractRegex, type RegexRequest } from "./nlp-regex";
self.onmessage = (event: MessageEvent<RegexRequest>) => {
  try {
    self.postMessage({ result: extractRegex(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
