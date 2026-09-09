import { expect, it } from "vitest";
import { buildRegexNfa, type RegexNfa } from "@/lib/nlp-regex-nfa";
import { parseRegexStructure } from "@/lib/nlp-pattern-ast";
function accepts(nfa: RegexNfa, text: string) {
  const closure = (input: Set<number>) => {
    const result = new Set(input),
      queue = [...input];
    for (let i = 0; i < queue.length; i++)
      for (const edge of nfa.edges)
        if (edge.kind === "epsilon" && edge.from === queue[i] && !result.has(edge.to)) {
          result.add(edge.to);
          queue.push(edge.to);
        }
    return result;
  };
  let states = closure(new Set([nfa.start]));
  for (const char of Array.from(text)) {
    const next = new Set<number>();
    for (const edge of nfa.edges)
      if (edge.kind === "character" && states.has(edge.from) && new RegExp(`^(?:${edge.label})$`, nfa.flags).test(char))
        next.add(edge.to);
    states = closure(next);
  }
  return states.has(nfa.accept);
}
it("Thompson graphs recognize alternation, concatenation, bounded repeats and loops", () => {
  for (const source of ["ab", "a|bc", "a?b*", "(ab|c)+", "a{0,3}", "(a|b){2,}", "[^x]\\d", "(?:ab)?", "a*?b"]) {
    const nfa = buildRegexNfa(source, "u"),
      regex = new RegExp(`^(?:${source})$`, "u");
    for (const text of ["", "a", "b", "c", "ab", "bc", "abc", "abab", "aa", "aaa", "aaaa", "abb", "b2", "x2"])
      expect(accepts(nfa, text), `${source}: ${text}`).toBe(regex.test(text));
  }
});
it("represents position assertions explicitly and preserves source ranges", () => {
  const nfa = buildRegexNfa("^a+$", "m");
  expect(nfa.edges.filter((edge) => edge.kind === "assertion").map((edge) => edge.label)).toEqual(["^", "$"]);
  for (const edge of nfa.edges.filter((edge) => edge.kind !== "epsilon"))
    expect(nfa.source.slice(edge.start, edge.end)).toBe(edge.label);
});
it("keeps the real AST when a construct cannot be represented as this finite-state graph", () => {
  for (const source of ["(a)\\1", "(?=a)a", "(?<=b)a", "a{100}"]) {
    expect(() => buildRegexNfa(source, "u")).toThrow();
    const structure = parseRegexStructure(source, "u");
    expect(structure.nodes.length).toBeGreaterThan(0);
    expect(structure.nfa).toBeNull();
    expect(structure.nfaError).toBeTruthy();
  }
});
