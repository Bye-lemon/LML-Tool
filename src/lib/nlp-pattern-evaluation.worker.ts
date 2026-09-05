import {
  evaluatePatternCase,
  type EvaluationCase,
  type EvaluationRule,
  type EvaluationSettings,
} from "./nlp-pattern-evaluation";

self.onmessage = (
  event: MessageEvent<{ id: number; sample: EvaluationCase; rule: EvaluationRule; settings: EvaluationSettings }>,
) => {
  const { id, sample, rule, settings } = event.data;
  try {
    self.postMessage({ kind: "result", id, result: evaluatePatternCase(sample, rule, settings) });
  } catch (error) {
    self.postMessage({
      kind: "result",
      id,
      result: { status: "match-error", error: error instanceof Error ? error.message : String(error) },
    });
  }
};
self.postMessage({ kind: "ready" });
