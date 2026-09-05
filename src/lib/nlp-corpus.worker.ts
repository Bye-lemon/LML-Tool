import { inspectCorpus, readCorpusFile } from "./nlp-corpus";

self.onmessage = async (event: MessageEvent) => {
  try {
    const result =
      event.data.kind === "read"
        ? await readCorpusFile(event.data.file)
        : inspectCorpus(event.data.files, event.data.maxLength, event.data.duplicateMode);
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
