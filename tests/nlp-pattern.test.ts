import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compilePathGlob,
  exportPatternExperiment,
  parsePatternSet,
  runPatternMatching,
  type PatternRequest,
} from "@/lib/nlp-pattern";
import { parseRegexStructure } from "@/lib/nlp-pattern-ast";
import { runPatternWorker, runRegexStructureWorker } from "@/lib/nlp-pattern-client";

const request = (text: string, patterns: string[], extras: Partial<PatternRequest> = {}): PatternRequest => ({
  text,
  patternSource: JSON.stringify(patterns),
  patternFormat: "json",
  method: "aho",
  overlap: "all",
  ignoreAsciiCase: false,
  ...extras,
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("literal matching algorithms and match semantics", () => {
  it("AC reports suffix outputs, nested matches and duplicate patterns with independent IDs", () => {
    const result = runPatternMatching(request("ushers", ["he", "she", "hers", "he"]));
    expect(result.matches.map((match) => [match.patternIndex, match.start, match.end])).toEqual([
      [1, 1, 4],
      [0, 2, 4],
      [2, 2, 6],
      [3, 2, 4],
    ]);
    expect(result.perPattern.map((entry) => entry.candidates)).toEqual([1, 1, 1, 1]);
    expect(result.stats.coveredUnits).toBe(5);
  });
  it("distinguishes leftmost-first from leftmost-longest and excludes later overlaps", () => {
    const input = request("Samwise Sam", ["Sam", "Samwise", "wise"]);
    expect(
      runPatternMatching({ ...input, overlap: "leftmost-first" }).matches.map((m) => [m.patternIndex, m.start]),
    ).toEqual([
      [0, 0],
      [2, 3],
      [0, 8],
    ]);
    expect(
      runPatternMatching({ ...input, overlap: "leftmost-longest" }).matches.map((m) => [m.patternIndex, m.start]),
    ).toEqual([
      [1, 0],
      [0, 8],
    ]);
  });
  it("KMP finds overlapping repeated prefixes with original UTF16 offsets", () => {
    const result = runPatternMatching(request("👋aaaaa\nAAAA", ["aaa"], { method: "kmp", ignoreAsciiCase: true }));
    expect(result.matches.map((m) => [m.start, m.end, m.line])).toEqual([
      [2, 5, 1],
      [3, 6, 1],
      [4, 7, 1],
      [8, 11, 2],
      [9, 12, 2],
    ]);
    expect(() => runPatternMatching(request("a", ["a", "b"], { method: "kmp" }))).toThrow("恰好 1");
  });
  it("AC and KMP match an independent overlapping indexOf oracle across deterministic generated cases", () => {
    let state = 42;
    const next = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state;
    };
    const chars = ["a", "b", "中", "👋"];
    for (let trial = 0; trial < 40; trial++) {
      const text = Array.from({ length: 30 }, () => chars[next() % chars.length]).join("");
      const patterns = Array.from({ length: 5 }, () => {
        const start = next() % text.length;
        return text.slice(start, start + 1 + (next() % 5));
      });
      const expected = patterns
        .flatMap((pattern, patternIndex) => {
          const found = [];
          for (let start = text.indexOf(pattern); start !== -1; start = text.indexOf(pattern, start + 1))
            found.push({ patternIndex, start, end: start + pattern.length });
          return found;
        })
        .sort((a, b) => a.start - b.start || a.patternIndex - b.patternIndex);
      expect(
        runPatternMatching(request(text, patterns)).matches.map(({ patternIndex, start, end }) => ({
          patternIndex,
          start,
          end,
        })),
      ).toEqual(expected);
      expect(runPatternMatching(request(text, [patterns[0]], { method: "kmp" })).matches.map((m) => m.start)).toEqual(
        expected.filter((m) => m.patternIndex === 0).map((m) => m.start),
      );
    }
  });
  it("keeps search transitions linear on long adversarial common-prefix input", () => {
    const text = "a".repeat(50000) + "b";
    for (const method of ["kmp", "aho"] as const) {
      const result = runPatternMatching(request(text, ["a".repeat(1024) + "b"], { method }));
      expect(result.matches).toHaveLength(1);
      expect(result.stats.searchSteps).toBeLessThanOrEqual(text.length * 2);
      expect(result.stats.states).toBeLessThanOrEqual(1026);
    }
  });
  it("limits candidate amplification and input before returning partial counts", () => {
    expect(() => runPatternMatching(request("a".repeat(20001), ["a"]))).toThrow("20,000");
    expect(() => runPatternMatching(request("x".repeat(1048577), ["x"]))).toThrow("1,048,576");
    expect(() => parsePatternSet(JSON.stringify(Array.from({ length: 257 }, () => "a")), "json")).toThrow("1–256");
  });
  it("imports IDs without trimming literal spaces, rejects duplicate IDs, exports reproducible settings", () => {
    expect(parsePatternSet(" a \n\nb", "lines").map((p) => p.pattern)).toEqual([" a ", "b"]);
    expect(
      parsePatternSet('{"version":1,"patterns":[{"id":"term","pattern":"语言","label":"术语"}]}', "json")[0].id,
    ).toBe("term");
    expect(() => parsePatternSet('[{"id":"x","pattern":"a"},{"id":"x","pattern":"b"}]', "json")).toThrow("重复");
    const original = request("👋 abc", ["abc"]);
    const exported = JSON.parse(exportPatternExperiment(original, runPatternMatching(original)));
    expect(exported.request).toEqual(original);
    expect(runPatternMatching(exported.request).matches).toEqual(exported.result.matches);
  });
});

describe("explicit path glob subset", () => {
  it("distinguishes segment stars, recursive stars and Unicode question matches", () => {
    expect(compilePathGlob("data/*.jsonl").test("data/zh/train.jsonl")).toBe(false);
    expect(compilePathGlob("data/**/*.jsonl").test("data/train.jsonl")).toBe(true);
    expect(compilePathGlob("data/**/*.jsonl").test("data/zh/train.jsonl")).toBe(true);
    expect(compilePathGlob("data/**train.jsonl").test("data/zh/train.jsonl")).toBe(false);
    expect(compilePathGlob("?.txt").test("👋.txt")).toBe(true);
    expect(compilePathGlob("file(1).txt").test("file(1).txt")).toBe(true);
    expect(compilePathGlob("file.txt").test("file.txt\u2028")).toBe(false);
    expect(() => compilePathGlob("@(foo|bar)")).toThrow("Glob 子集");
    expect(() => compilePathGlob("[ab]*")).toThrow("Glob 子集");
  });
  it("matches whole original CRLF records and normalizes Windows separators without offset drift", () => {
    const result = runPatternMatching(request("data\\a.jsonl\r\nother.txt", ["data/*.jsonl"], { method: "glob" }));
    expect(result.matches).toEqual([{ patternIndex: 0, start: 0, end: 12, line: 1 }]);
    expect(result.stats.searchSteps).toBe(2);
  });
});

describe("real regexpp AST structure", () => {
  it("represents groups, alternatives, quantifiers, assertions, ranges and references at exact source offsets", () => {
    const source = "^(?<x>a|b{2,4}?)(?=c)[A-Z]\\1$";
    const graph = parseRegexStructure(source, "u");
    for (const node of graph.nodes) expect(source.slice(node.start, node.end)).toBe(node.raw);
    for (const type of [
      "CapturingGroup",
      "Alternative",
      "Quantifier",
      "Assertion",
      "CharacterClassRange",
      "Backreference",
    ])
      expect(
        graph.nodes.some((node) => node.type === type),
        type,
      ).toBe(true);
    expect(graph.nodes.find((node) => node.type === "Quantifier")?.detail).toContain("懒惰");
    expect(graph.nodes.find((node) => node.raw === "(?=c)")?.detail).toContain("零宽");
    expect(graph.warnings.some((warning) => warning.includes("DFA"))).toBe(true);
  });
  it("rejects syntax errors, unsupported flags and excessive graph complexity", () => {
    expect(() => parseRegexStructure("(?<x>", "u")).toThrow();
    expect(() => parseRegexStructure("[a&&b]", "v")).toThrow("Unicode Sets");
    expect(() => parseRegexStructure("a".repeat(300), "u")).toThrow("256");
    expect(() => parseRegexStructure("(".repeat(50) + "a" + ")".repeat(50), "u")).toThrow("40");
  });
  it("terminates the AST worker and matcher worker within the same enforced budget", async () => {
    vi.useFakeTimers();
    const terminate = vi.fn();
    vi.stubGlobal(
      "Worker",
      class {
        terminate = terminate;
        postMessage() {}
      },
    );
    const ast = expect(runRegexStructureWorker("(a+)+", "u")).rejects.toThrow("超过 2 秒");
    const matching = expect(runPatternWorker(request("aaa", ["a"]))).rejects.toThrow("超过 2 秒");
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all([ast, matching]);
    expect(terminate).toHaveBeenCalledTimes(2);
  });
});
