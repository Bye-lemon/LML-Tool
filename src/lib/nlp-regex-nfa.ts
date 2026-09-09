import { RegExpParser, type AST } from "@eslint-community/regexpp";
export interface NfaEdge {
  from: number;
  to: number;
  label: string;
  kind: "epsilon" | "character" | "assertion";
  start: number;
  end: number;
}
export interface RegexNfa {
  source: string;
  flags: string;
  states: number;
  start: number;
  accept: number;
  edges: NfaEdge[];
}

/** Thompson epsilon-NFA for the regular subset; captures and match priority are not simulated. */
export function buildRegexNfa(source: string, flags: string): RegexNfa {
  if (!source.length || source.length > 2048) throw new Error("状态图支持 1–2,048 个 UTF-16 单元的表达式。");
  if (/[^gimsuy]/.test(flags)) throw new Error("状态图支持 g i m s u y 标志。");
  const parser = new RegExpParser({ ecmaVersion: 2024 });
  parser.parseFlags(flags);
  const pattern = parser.parsePattern(source, 0, source.length, { unicode: flags.includes("u") });
  const edges: NfaEdge[] = [];
  let states = 0;
  const state = () => {
    if (states >= 128) throw new Error("展开后超过 128 个状态，请缩小重复次数或表达式；语法树仍可查看。");
    return states++;
  };
  const edge = (from: number, to: number, node: AST.Node, kind: NfaEdge["kind"] = "epsilon", label = "ε") => {
    if (edges.length >= 256) throw new Error("超过 256 条转移，请缩小表达式。");
    edges.push({ from, to, label, kind, start: node.start, end: node.end });
  };
  type Fragment = { start: number; end: number };
  function compile(node: AST.Pattern | AST.Alternative | AST.Element, depth = 0): Fragment {
    if (depth > 40) throw new Error("嵌套超过 40 层，无法显示状态图。");
    const start = state(),
      end = state();
    switch (node.type) {
      case "Pattern":
      case "Group":
      case "CapturingGroup":
        for (const branch of node.alternatives) {
          const fragment = compile(branch, depth + 1);
          edge(start, fragment.start, node);
          edge(fragment.end, end, node);
        }
        break;
      case "Alternative": {
        let cursor = start;
        for (const element of node.elements) {
          const fragment = compile(element, depth + 1);
          edge(cursor, fragment.start, node);
          cursor = fragment.end;
        }
        edge(cursor, end, node);
        break;
      }
      case "Quantifier": {
        if (node.min > 32 || (node.max !== Infinity && node.max > 32))
          throw new Error("状态图只展开最多 32 次有限重复；语法树保留原始量词。");
        let cursor = start;
        for (let i = 0; i < node.min; i++) {
          const fragment = compile(node.element, depth + 1);
          edge(cursor, fragment.start, node);
          cursor = fragment.end;
        }
        if (node.max === Infinity) {
          const fragment = compile(node.element, depth + 1);
          edge(cursor, end, node);
          edge(cursor, fragment.start, node);
          edge(fragment.end, cursor, node);
        } else {
          for (let i = node.min; i < node.max; i++) {
            const fragment = compile(node.element, depth + 1);
            edge(cursor, end, node);
            edge(cursor, fragment.start, node);
            cursor = fragment.end;
          }
          edge(cursor, end, node);
        }
        break;
      }
      case "Character":
      case "CharacterSet":
      case "CharacterClass":
        edge(start, end, node, "character", node.raw);
        break;
      case "Assertion":
        if (node.kind === "lookahead" || node.kind === "lookbehind")
          throw new Error("前瞻 / 后顾断言暂不转换为状态图；请切换到语法树查看真实结构。");
        edge(start, end, node, "assertion", node.raw);
        break;
      case "Backreference":
        throw new Error("反向引用依赖先前捕获内容，不能转换为这里的有限状态图；请查看语法树。");
      default:
        throw new Error("该语法暂不支持状态图，请查看语法树。");
    }
    return { start, end };
  }
  const result = compile(pattern);
  return { source, flags, states, start: result.start, accept: result.end, edges };
}
