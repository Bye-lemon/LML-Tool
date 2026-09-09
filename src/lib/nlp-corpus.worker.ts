import { readCorpusFile } from "./nlp-corpus";

self.onmessage = async (event: MessageEvent) => {
  try {
    const result = await readCorpusFile(event.data.file);
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
