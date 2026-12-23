import { detectFormat, fixOfficeFile, lintOfficeFile } from "./engine";
import type { OfficeLintRequest, OfficeLintResponse } from "./worker-protocol";

function reply(message: OfficeLintResponse): void {
  self.postMessage(message);
}

self.onmessage = (event: MessageEvent<OfficeLintRequest>) => {
  const request = event.data;
  void (async () => {
    try {
      if (request.kind === "detect") {
        reply({ kind: "result", result: await detectFormat(request.bytes, request.fileName) });
        return;
      }
      const options = {
        onProgress: (progress: Extract<OfficeLintResponse, { kind: "progress" }>["progress"]) =>
          reply({ kind: "progress", progress }),
        fonts: request.fonts,
      };
      if (request.kind === "lint") {
        const result = await lintOfficeFile(request.bytes, request.fileName, request.enabledRuleIds, options);
        reply({ kind: "result", result });
      } else {
        const result = await fixOfficeFile(request.bytes, request.fileName, request.enabledRuleIds, options);
        reply({ kind: "result", result });
      }
    } catch (error) {
      reply({
        kind: "error",
        name: error instanceof Error ? error.name : "Error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  })();
};
