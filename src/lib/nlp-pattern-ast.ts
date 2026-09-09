import { RegExpParser, type AST } from "@eslint-community/regexpp";
import { buildRegexNfa, type RegexNfa } from "./nlp-regex-nfa";

export interface RegexStructureNode {
  id: number;
  parentId: number | null;
  type: string;
  label: string;
  detail: string;
  raw: string;
  start: number;
  end: number;
  depth: number;
}
export interface RegexStructure {
  source: string;
  flags: string;
  nodes: RegexStructureNode[];
  warnings: string[];
  parser: string;
  nfa: RegexNfa | null;
  nfaError: string | null;
}
export function parseRegexStructure(source: string, flags: string): RegexStructure {
  if (!source.length || source.length > 2048) throw new Error("结构解析支持 1–2,048 个 UTF-16 单元的表达式。");
  if (/[^gimsuy]/.test(flags) || new Set(flags).size !== flags.length)
    throw new Error("结构图与执行引擎当前只支持 g i m s u y；不支持 v / Unicode Sets。");
  const parser = new RegExpParser({ ecmaVersion: 2024 });
  parser.parseFlags(flags);
  const ast = parser.parsePattern(source, 0, source.length, { unicode: flags.includes("u") });
  const nodes: RegexStructureNode[] = [];
  const warnings = new Set<string>();
  let capture = 0;
  const visit = (node: AST.Node, parentId: number | null, depth: number) => {
    if (nodes.length >= 256 || depth > 40)
      throw new Error("结构图最多 256 个节点、40 层嵌套；请缩小表达式后查看。匹配执行可单独运行。");
    let label: string;
    let detail: string;
    let children: AST.Node[] = [];
    switch (node.type) {
      case "Pattern":
        label = "表达式";
        detail = `${node.alternatives.length} 个分支；分支按从左到右尝试`;
        children = node.alternatives;
        break;
      case "Alternative":
        label = node.elements.length ? "顺序连接" : "空分支 ε";
        detail = `依次匹配 ${node.elements.length} 个子项`;
        children = node.elements;
        break;
      case "CapturingGroup":
        capture++;
        label = node.name ? `捕获组 ${capture} · ${node.name}` : `捕获组 ${capture}`;
        detail = "记录匹配内容，可用于编号/命名回溯引用与替换";
        children = node.alternatives;
        break;
      case "Group":
        label = "非捕获组";
        detail = "对分支和量词分组，不创建捕获槽";
        children = node.alternatives;
        break;
      case "Quantifier":
        label = `重复 ${node.min}–${node.max === Infinity ? "∞" : node.max}`;
        detail = node.greedy
          ? "贪婪：优先尝试更多次，再按后续匹配需要回退"
          : "懒惰：优先尝试更少次，再按后续匹配需要扩展";
        children = [node.element];
        if (node.element.type === "Group" || node.element.type === "CapturingGroup")
          warnings.add("量词包裹分组时可能产生回溯开销；结构图不证明执行复杂度，运行仍受 Worker 时间预算限制。");
        break;
      case "Assertion": {
        if (node.kind === "lookahead" || node.kind === "lookbehind") {
          label = `${node.negate ? "负向" : "正向"}${node.kind === "lookahead" ? "前瞻" : "后顾"}`;
          detail = "零宽断言：检查上下文，不消费匹配文本";
          children = node.alternatives;
        } else {
          label =
            node.kind === "start"
              ? "起始断言 ^"
              : node.kind === "end"
                ? "结束断言 $"
                : "negate" in node && node.negate
                  ? "非词边界 \\B"
                  : "词边界 \\b";
          detail = "零宽位置断言；^ / $ 受 m 标志影响";
        }
        break;
      }
      case "Character":
        label = `字符 ${JSON.stringify(String.fromCodePoint(node.value))}`;
        detail = `U+${node.value.toString(16).toUpperCase().padStart(4, "0")}`;
        break;
      case "CharacterSet":
        label = node.raw;
        detail =
          node.kind === "any"
            ? "任意字符；是否包含换行取决于 s 标志"
            : `字符集合 ${node.kind}${"negate" in node && node.negate ? "（补集）" : ""}`;
        break;
      case "CharacterClass":
        label = node.negate ? "排除字符类" : "字符类";
        detail = `从 ${node.elements.length} 个集合项中${node.negate ? "排除" : "任选"}一个字符`;
        children = node.elements;
        break;
      case "CharacterClassRange":
        label = `范围 ${node.raw}`;
        detail = "包含两个端点，按字符值比较范围";
        children = [node.min, node.max];
        break;
      case "Backreference":
        label = `回溯引用 ${node.raw}`;
        detail = "匹配先前捕获组的相同文本；不是对字符类的引用";
        warnings.add("包含回溯引用，不能将此结构图视作等价 DFA。");
        break;
      default:
        throw new Error(`暂不支持可视化 AST 节点 ${node.type}，未生成近似图。`);
    }
    const id = nodes.length;
    nodes.push({
      id,
      parentId,
      type: node.type,
      label,
      detail,
      raw: node.raw,
      start: node.start,
      end: node.end,
      depth,
    });
    for (const child of children) visit(child, id, depth + 1);
  };
  visit(ast, null, 0);
  let nfa: RegexNfa | null = null,
    nfaError: string | null = null;
  try {
    nfa = buildRegexNfa(source, flags);
  } catch (error) {
    nfaError = error instanceof Error ? error.message : String(error);
  }
  return {
    source,
    flags,
    nodes,
    warnings: [...warnings],
    parser: "@eslint-community/regexpp · ECMAScript 2024",
    nfa,
    nfaError,
  };
}
