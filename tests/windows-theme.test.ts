import { readFileSync } from "node:fs";
import postcss, { type AtRule, type ChildNode, type Container } from "postcss";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/styles/windows-theme.css", "utf8");
const indexSource = readFileSync("src/index.css", "utf8");
const buttonSource = readFileSync("src/components/ui/button.tsx", "utf8");

/* --- CSS model: parsed with postcss so "@media" bodies and top-level rules never mix --- */
// Parse up front so a syntax error fails the suite before any assertion, with the file name.
const themeRoot = postcss.parse(source, { from: "src/styles/windows-theme.css" });
const indexRoot = postcss.parse(indexSource, { from: "src/index.css" });

function collapse(text: string) {
  return text.replace(/\s+/g, " ").trim();
}
// The contract normalizes whitespace only: text runs are collapsed, commas get one space after,
// and padding inside brackets and around combinators is dropped. Pseudo-class arguments keep
// their text: ":is(.cm-editor, .config-codemirror-wrap, ...)" normalizes the same way everywhere.
function normalizeSelector(selector: string) {
  return collapse(selector)
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s*([()[\]])/g, "$1")
    .replace(/(?<![\w-])\s*([>+~])\s*/g, " $1 ");
}
function normalizeMedia(params: string) {
  return collapse(params)
    .toLowerCase()
    .replace(/\s*:\s*/g, ": ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\(\s*/g, "(")
    .replace(/\s*\)/g, ")");
}
function normalizeValue(value: string) {
  const collapsed = collapse(value).replace(/\s*!\s*important$/i, "");
  return collapsed
    .replace(/\s*,\s*/g, ", ")
    .replace(/\(\s*/g, "(")
    .replace(/\s*\)/g, ")");
}

// Split a selector list on top-level commas only: parens, brackets and strings are skipped,
// so ":is(a, b)" stays a single member.
function splitSelectorList(list: string) {
  const members: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth -= 1;
    else if (ch === "," && depth === 0) {
      members.push(list.slice(start, i));
      start = i + 1;
    }
  }
  members.push(list.slice(start));
  return members.map((member) => normalizeSelector(member)).filter(Boolean);
}

// Split a comma-separated CSS value list on commas outside parens, so "rgb(0 0 0 / 12%)"
// and "color-mix(...)" stay intact.
function splitValueList(value: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts.filter(Boolean);
}

// "0" and "0px" are the same offset; "2px" is not.
function isZeroLength(token: string | undefined) {
  return token !== undefined && /^[+-]?0(?:\.0+)?(?:px)?$/.test(token);
}
// A shadow layer such as "0 8px 10px 1px rgb(0 0 0 / 12%)" spreads laterally only through its
// 1px spread: the x offset is 0 (horizontal symmetry), while the y offset may be 0 or any
// non-negative downward projection. "2px 8px 10px 1px" has a visible horizontal offset and
// does not count.
function isHorizontalSpreadLayer(layer: string) {
  const tokens = layer.split(/\s+/);
  const colour = tokens.findIndex((token) => /^(?:#|rgb|rgba|hsl|hsla|color-mix|var\()/i.test(token));
  const lengths = colour === -1 ? tokens : tokens.slice(0, colour);
  if (lengths.length !== 4) return false;
  if (!lengths.every((token) => /^-?\d+(?:\.\d+)?(?:px|rem)?$/.test(token))) return false;
  if (lengths[1].trim().startsWith("-")) return false;
  return lengths[3] === "1px" && isZeroLength(lengths[0]);
}

// Every rule whose selector list has the selector as an exact member, in document order.
// Rules nested in an at-rule are found, but a nested rule and a top-level rule stay
// separate entries: the caller decides which scope to read.
function rulesFor(container: Container, selector: string) {
  const wanted = normalizeSelector(selector);
  const out: ChildNode[] = [];
  const walk = (node: Container) => {
    for (const child of node.nodes ?? []) {
      if (child.type === "rule" && splitSelectorList(child.selector).includes(wanted)) {
        out.push(child);
      } else if (child.type === "atrule" && child.nodes) {
        walk(child);
      }
    }
  };
  walk(container);
  return out;
}

// Rules declared directly inside one at-rule: a nested at-rule keeps its own block and is
// not searched, so a rule inside a child block never answers for its parent.
function rulesInAtRule(atRule: AtRule, selector: string) {
  const wanted = normalizeSelector(selector);
  const out: ChildNode[] = [];
  for (const child of atRule.nodes ?? []) {
    if (child.type === "rule" && splitSelectorList(child.selector).includes(wanted)) out.push(child);
  }
  return out;
}

// At-rules of one type whose params match, in document order; nested at-rules (e.g. a
// "@media" inside "@supports") are found too.
function atRulesFor(container: Container, name: string, params: string) {
  const wanted = normalizeMedia(params);
  const out: AtRule[] = [];
  const walk = (node: Container) => {
    for (const child of node.nodes ?? []) {
      if (child.type === "atrule") {
        if (child.name.toLowerCase() === name && normalizeMedia(child.params) === wanted) {
          out.push(child);
        }
        if (child.nodes) walk(child);
      }
    }
  };
  walk(container);
  return out;
}

// First rule with the selector inside the first @media block whose params match. When that
// selector appears in several blocks with the same params, the first block that contains it
// wins; the lookup never reads a rule from a block with different params.
function ruleInMedia(container: Container, params: string, selector: string) {
  for (const media of atRulesFor(container, "media", params)) {
    const [rule] = rulesInAtRule(media, selector);
    if (rule) return rule;
  }
  return null;
}

// Declarations of one rule: own declarations only, nested rules skipped.
function declarations(rule: ChildNode | null) {
  const out: Array<[string, string]> = [];
  if (!rule) return out;
  for (const child of (rule as Container).nodes ?? []) {
    if (child.type === "decl") out.push([child.prop, normalizeValue(child.value)]);
  }
  return out;
}
function declarationValue(rule: ChildNode | null, prop: string) {
  const found = declarations(rule).filter(([name]) => name === prop);
  return found.length ? found[found.length - 1][1] : null;
}
function tokensOf(rule: ChildNode | null) {
  return Object.fromEntries(declarations(rule).filter(([name]) => name.startsWith("--")));
}

// Top-level blocks only: the light palette is the top-level ":root" rule and the dark
// palette is the top-level ".dark" rule merged over it. Neither reads a rule that lives
// inside "@media (forced-colors: active)", even when that rule also matches ":root".
function topLevelRule(container: Container, selector: string) {
  const wanted = normalizeSelector(selector);
  const matches = (container.nodes ?? []).filter(
    (node): node is ChildNode => node.type === "rule" && splitSelectorList(node.selector).includes(wanted),
  );
  return matches.pop() ?? null;
}
const light = tokensOf(topLevelRule(themeRoot, ":root"));
const dark = { ...light, ...tokensOf(topLevelRule(themeRoot, ".dark")) };

function luminance(hex: string) {
  const values = hex
    .replace("#", "")
    .match(/../g)!
    .map((v) => parseInt(v, 16) / 255);
  const [r, g, b] = values.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/* --- system colours accepted in forced-colors mode --- */
const SYSTEM_COLOR_KEYWORDS = new Set([
  "Canvas",
  "CanvasText",
  "ButtonFace",
  "ButtonText",
  "Highlight",
  "HighlightText",
  "LinkText",
  "GrayText",
  "Field",
  "FieldText",
  "SelectedItem",
  "SelectedItemText",
  "Mark",
  "MarkText",
]);

/* --- class names settings rendered by src/components/ui/button.tsx, per cva variant --- */
function balancedBlock(open: number) {
  let depth = 0;
  for (let i = open; i < buttonSource.length; i += 1) {
    if (buttonSource[i] === "{") depth += 1;
    else if (buttonSource[i] === "}") {
      depth -= 1;
      if (depth === 0) return buttonSource.slice(open + 1, i);
    }
  }
  throw new Error("unbalanced braces at offset " + open);
}
function variantClasses() {
  const variantKey = buttonSource.indexOf("variant:");
  expect(variantKey, "button.tsx has a variant: key").toBeGreaterThan(-1);
  const open = buttonSource.indexOf("{", variantKey);
  expect(open, "variant block opens").toBeGreaterThan(variantKey);
  const block = balancedBlock(open);
  const entries = [...block.matchAll(/^\s*([\w-]+)\s*:\s*"([^"]*)"/gm)].map((m) => [
    m[1],
    m[2].split(/\s+/).filter(Boolean),
  ]);
  expect(entries.length, "variant entries").toBeGreaterThan(0);
  return Object.fromEntries(entries) as Record<string, string[]>;
}
const buttonVariants = variantClasses();

for (const [name, theme] of [
  ["light", light],
  ["dark", dark],
] as const) {
  describe(name + " Windows palette", () => {
    it("keeps normal text, links, action labels and status text at 4.5:1", () => {
      const pairs = [
        ["--foreground", "--background"],
        ["--muted-foreground", "--background"],
        ["--muted-foreground", "--card"],
        ["--link", "--background"],
        ["--primary-foreground", "--primary"],
        ["--primary-foreground", "--primary-hover"],
        ["--primary-foreground", "--primary-pressed"],
        ["--selection-text", "--selection"],
        ["--success", "--success-surface"],
        ["--warning", "--warning-surface"],
        ["--destructive", "--destructive-surface"],
        ["--destructive-foreground", "--destructive"],
      ];
      for (const [fg, bg] of pairs) {
        expect(contrast(theme[fg], theme[bg]), fg + " on " + bg).toBeGreaterThanOrEqual(4.5);
      }
    });

    it("keeps control boundaries and the keyboard outline at 3:1", () => {
      expect(contrast(theme["--input"], theme["--control"])).toBeGreaterThanOrEqual(3);
      expect(contrast(theme["--ring"], theme["--background"])).toBeGreaterThanOrEqual(3);
    });
  });
}

/* --- AC-01: local Segoe UI Variable opsz aliases and Chinese fallback stacks --- */
describe("AC-01 local font aliases and fallbacks", () => {
  it("declares four local() Segoe UI Variable opsz aliases without network urls", () => {
    const faces = indexRoot.nodes.filter(
      (node): node is AtRule => node.type === "atrule" && node.name.toLowerCase() === "font-face",
    );
    const localFaces = faces.filter((face) => (declarationValue(face, "src") ?? "").includes("local("));
    expect(localFaces).toHaveLength(4);
    const expected: Array<[string, string, string]> = [
      ["LML Segoe UI Variable Small", "Segoe UI Variable Small", "8"],
      ["LML Segoe UI Variable Caption", "Segoe UI Variable Small", "9"],
      ["LML Segoe UI Variable Text", "Segoe UI Variable Text", "10.5"],
      ["LML Segoe UI Variable Display", "Segoe UI Variable Display", "36"],
    ];
    for (const [family, localName, opsz] of expected) {
      const face = localFaces.find((candidate) => declarationValue(candidate, "font-family") === '"' + family + '"');
      expect(face, "@font-face " + family).toBeTruthy();
      const src = declarationValue(face!, "src") ?? "";
      expect(src).toContain("local(" + JSON.stringify(localName) + ")");
      expect(src).not.toContain("url(");
      expect(declarationValue(face!, "font-variation-settings"), family + " opsz").toBe('"opsz" ' + opsz);
      expect(declarationValue(face!, "font-weight"), family + " weight").toBe("100 900");
    }
  });

  it("keeps Microsoft YaHei UI and Noto Sans SC in all four font stacks", () => {
    const themeBlock = atRulesFor(indexRoot, "theme", "inline")[0] ?? null;
    expect(themeBlock, "@theme inline block").toBeTruthy();
    const scopes = [themeBlock, topLevelRule(indexRoot, ":root")].filter(Boolean) as ChildNode[];
    for (const variable of ["--font-sans-small", "--font-sans-caption", "--font-sans", "--font-sans-display"]) {
      const value = scopes.map((scope) => declarationValue(scope, variable)).find(Boolean) ?? null;
      expect(value, variable).toBeTruthy();
      expect(value!).toContain('"Microsoft YaHei UI"');
      expect(value!).toContain('"Noto Sans SC"');
    }
  });
});

/* --- AC-02: dual-stroke focus ring --- */
describe("AC-02 dual-stroke focus ring", () => {
  it("maps --focus-inner to translucent light / dark values and Canvas under forced-colors", () => {
    expect(light["--focus-inner"]).toBe("rgb(255 255 255 / 70%)");
    expect(dark["--focus-inner"]).toBe("rgb(0 0 0 / 70%)");
    const forcedRoot = ruleInMedia(themeRoot, "(forced-colors: active)", ":root");
    expect(forcedRoot, "forced-colors :root rule in windows-theme.css").toBeTruthy();
    expect(tokensOf(forcedRoot)["--focus-inner"]).toBe("Canvas");
  });

  it("applies the outer and inset focus strokes in index.css", () => {
    const focus = rulesFor(indexRoot, ".focus-windows:focus-visible")[0] ?? null;
    expect(focus, ".focus-windows:focus-visible rule").toBeTruthy();
    expect(declarationValue(focus, "outline")).toBe("2px solid var(--ring)");
    expect(declarationValue(focus, "outline-offset")).toBe("1px");
    expect(declarationValue(focus, "box-shadow")).toBe("0 0 0 1px var(--focus-inner)");

    const inset = rulesFor(indexRoot, ".scroll-area-inset-focus.focus-windows:focus-visible")[0] ?? null;
    expect(inset, ".scroll-area-inset-focus.focus-windows:focus-visible rule").toBeTruthy();
    expect(declarationValue(inset, "outline-offset")).toBe("-2px");
    expect(declarationValue(inset, "box-shadow")).toBe("inset 0 0 0 1px var(--focus-inner)");
  });

  it("keeps a real CanvasText outline and drops shadows under forced-colors", () => {
    const focus = ruleInMedia(indexRoot, "(forced-colors: active)", ":focus-visible");
    expect(focus, "forced-colors :focus-visible rule in index.css").toBeTruthy();
    expect(declarationValue(focus, "outline")).toMatch(/^2px solid CanvasText$/);
    expect(focus!.toString()).toMatch(/outline\s*:\s*2px solid CanvasText !important/);
    expect(declarationValue(focus, "box-shadow")).toBe("none");
    expect(focus!.toString()).toMatch(/box-shadow\s*:\s*none !important/);
  });
});

/* --- AC-03: layered strokes and input accent bar --- */
describe("AC-03 layered strokes and input accent bar", () => {
  const strokeTokens = [
    "--control-stroke-top",
    "--control-stroke-bottom",
    "--divider-stroke",
    "--flyout-stroke",
    "--input-stroke-bottom",
  ];

  it("defines the five stroke tokens in light, dark and forced-colors", () => {
    const forcedRoot = ruleInMedia(themeRoot, "(forced-colors: active)", ":root");
    expect(forcedRoot, "forced-colors :root rule in windows-theme.css").toBeTruthy();
    const forced = tokensOf(forcedRoot);
    // Scope guard: the forced-colors ":root" rule is a separate block from the light
    // palette. It reads Highlight / Canvas there and must not leak into "light" or "dark".
    expect(forced["--primary"]).toBe("Highlight");
    expect(forced["--background"]).toBe("Canvas");
    expect(forced["--focus-inner"]).toBe("Canvas");
    for (const token of strokeTokens) {
      expect(light[token], ":root " + token).toBeTruthy();
      expect(dark[token], ".dark " + token).toBeTruthy();
      expect(forced[token], "forced-colors " + token).toBeTruthy();
    }
  });

  it("renders the 2px bottom accent bar on focused or open windows inputs", () => {
    const focus = rulesFor(indexRoot, ".windows-input:focus-visible")[0] ?? null;
    const open = rulesFor(indexRoot, ".windows-input[data-open]")[0] ?? null;
    expect(focus, ".windows-input:focus-visible rule").toBeTruthy();
    expect(open, ".windows-input[data-open] rule").toBeTruthy();
    for (const rule of [focus, open]) {
      expect(declarationValue(rule, "border-bottom-color"), rule!.toString()).toBe("var(--primary)");
      expect(declarationValue(rule, "box-shadow"), rule!.toString()).toMatch(/^inset 0 -1px 0 var\(--primary\)$/);
    }
  });

  it("keeps the non-disabled input on the new bottom stroke token", () => {
    const inputs = rulesFor(indexRoot, ".windows-input");
    expect(inputs.length, ".windows-input rules").toBeGreaterThan(0);
    const base = inputs.find((rule) => declarationValue(rule, "border-bottom-color") !== null) ?? null;
    expect(base, ".windows-input with a bottom stroke").toBeTruthy();
    expect(declarationValue(base, "border-bottom-color")).toBe("var(--input-stroke-bottom)");
    expect(declarationValue(base, "border-top-color")).toBe("var(--control-stroke-top)");
    expect(declarationValue(base, "border-color")).toBe("var(--input)");
  });

  it("applies layered top / bottom strokes to secondary buttons outside forced-colors", () => {
    const button = ruleInMedia(indexRoot, "(forced-colors: none)", ".windows-button-outline:not(:disabled)");
    expect(button, ".windows-button-outline:not(:disabled) under forced-colors: none").toBeTruthy();
    expect(declarationValue(button, "border-top-color")).toBe("var(--control-stroke-top)");
    expect(declarationValue(button, "border-bottom-color")).toBe("var(--control-stroke-bottom)");
    expect(declarationValue(button, "border-color")).toBe("var(--control-stroke-top)");
    // The selector is limited to the outline / secondary variants: the component emits the
    // semantic class for those two variants only.
    for (const variant of ["outline", "secondary"]) {
      expect(buttonVariants[variant], "variant " + variant).toBeTruthy();
      expect(buttonVariants[variant], variant + " emits windows-button-outline").toContain("windows-button-outline");
    }
    for (const variant of ["default", "destructive", "ghost", "link"]) {
      expect(buttonVariants[variant], "variant " + variant).toBeTruthy();
      expect(buttonVariants[variant], variant + " does not emit windows-button-outline").not.toContain(
        "windows-button-outline",
      );
    }
    // The semantic class is a plain class-name token, not part of a compound token.
    expect(buttonVariants.outline).toContain("windows-button-outline");
    expect(buttonVariants.secondary).toContain("windows-button-outline");
  });
});

/* --- AC-04: flyout stroke ring and single shadow source --- */
describe("AC-04 flyout stroke ring and single shadow source", () => {
  it("removes the static shadow definitions from the @theme block", () => {
    const themeBlock = atRulesFor(indexRoot, "theme", "inline")[0] ?? null;
    expect(themeBlock, "@theme inline block").toBeTruthy();
    for (const shadow of ["--shadow-raised", "--shadow-popover", "--shadow-modal"]) {
      expect(declarationValue(themeBlock, shadow), shadow).toBeNull();
    }
  });

  it("defines all three shadows in windows-theme.css light and dark with a 1px popover spread", () => {
    for (const shadow of ["--shadow-raised", "--shadow-popover", "--shadow-modal"]) {
      expect(light[shadow], ":root " + shadow).toBeTruthy();
      expect(dark[shadow], ".dark " + shadow).toBeTruthy();
    }
    for (const [name, theme] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const layers = splitValueList(theme["--shadow-popover"]);
      const spread = layers.filter(isHorizontalSpreadLayer);
      expect(
        spread,
        name + " --shadow-popover has a 0 y blur 1px layer (horizontal x-offset = 0, spread = 1px)",
      ).not.toHaveLength(0);
    }
  });

  it("stacks the 1px flyout stroke ring with the popover shadow outside forced-colors", () => {
    const flyout = ruleInMedia(indexRoot, "(forced-colors: none)", ".windows-flyout");
    expect(flyout, ".windows-flyout under forced-colors: none").toBeTruthy();
    expect(splitValueList(declarationValue(flyout, "box-shadow") ?? "")).toContain("0 0 0 1px var(--flyout-stroke)");
    expect(splitValueList(declarationValue(flyout, "box-shadow") ?? "")).toContain("var(--shadow-popover)");
    expect(declarationValue(flyout, "border-color")).toBe("transparent");
  });

  it("folds the outer and inner radius of flyouts with var(--radius) outside forced-colors", () => {
    const roundedXl = ruleInMedia(indexRoot, "(forced-colors: none)", ".windows-flyout.rounded-xl");
    const roundedMd = ruleInMedia(indexRoot, "(forced-colors: none)", ".windows-flyout.rounded-md");
    expect(roundedXl, ".windows-flyout.rounded-xl under forced-colors: none").toBeTruthy();
    expect(roundedMd, ".windows-flyout.rounded-md under forced-colors: none").toBeTruthy();
    const xlRadius = declarationValue(roundedXl, "border-radius");
    const mdRadius = declarationValue(roundedMd, "border-radius");
    expect(xlRadius, "flyout rounded-xl radius derives from var(--radius)").toMatch(
      /^calc\(\s*var\(--radius\)\s*\+\s*(?:3\.5|4\.5)px\s*\)$/,
    );
    expect(mdRadius, "flyout rounded-md radius derives from var(--radius)").toMatch(
      /^calc\(\s*var\(--radius\)\s*[-+]\s*0\.5px\s*\)$/,
    );
    // A tooltip keeps its small radius: rounded-md is never forced to the 8px large radius.
    expect(mdRadius, "tooltip rounded-md radius").not.toBe("8px");
    expect(light["--radius"], "windows-theme.css --radius").toBeTruthy();
  });

  it("falls back to a 2px CanvasText border with no shadow for flyouts and dialogs under forced-colors", () => {
    const selectors = [
      ".windows-flyout",
      '[role="dialog"]',
      '[role="alertdialog"]',
      '[role="menu"]',
      '[role="listbox"]',
      '[role="tooltip"]',
      '[role="alert"]',
    ];
    for (const selector of selectors) {
      const block = ruleInMedia(indexRoot, "(forced-colors: active)", selector);
      expect(block, selector + " under forced-colors: active").toBeTruthy();
      expect(declarationValue(block, "border"), selector).toMatch(/^[2-9]px solid CanvasText$/);
      expect(declarationValue(block, "box-shadow"), selector).toBe("none");
    }
  });
});

/* --- AC-05: theme guards for forced-colors and Mica --- */
describe("AC-05 theme guards", () => {
  it("has no fixed colour values and no shadows in the forced-colors block", () => {
    const forcedRoot = ruleInMedia(themeRoot, "(forced-colors: active)", ":root");
    expect(forcedRoot, "forced-colors :root rule in windows-theme.css").toBeTruthy();
    for (const [prop, value] of declarations(forcedRoot)) {
      expect(value, prop).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(value, prop).not.toMatch(/\brgba?\(/i);
      expect(value, prop).not.toMatch(/\bhsla?\(/i);
    }
    const forcedTokens = tokensOf(forcedRoot);
    for (const shadow of ["--shadow-raised", "--shadow-popover", "--shadow-modal"]) {
      expect(forcedTokens[shadow], shadow).toBe("none");
    }
  });

  it("maps --focus-inner and the five stroke tokens to system colour keywords", () => {
    const forced = tokensOf(ruleInMedia(themeRoot, "(forced-colors: active)", ":root"));
    const mapped = [
      "--focus-inner",
      "--control-stroke-top",
      "--control-stroke-bottom",
      "--divider-stroke",
      "--flyout-stroke",
      "--input-stroke-bottom",
    ];
    for (const token of mapped) {
      const value = forced[token];
      expect(value, token + " mapped").toBeTruthy();
      expect(SYSTEM_COLOR_KEYWORDS.has(value ?? ""), token + " -> " + value).toBe(true);
    }
  });

  it("resets editor and dialog surfaces back to solid tokens inside the Mica block", () => {
    const selector =
      'html[data-window-backdrop="mica"] .app-content :is(.cm-editor, .config-codemirror-wrap, [role="dialog"], [role="alertdialog"])';
    const block = ruleInMedia(
      themeRoot,
      "(forced-colors: none) and (prefers-reduced-transparency: no-preference)",
      selector,
    );
    expect(block, "editor and dialog reset rule inside the Mica block").toBeTruthy();
    expect(declarationValue(block, "--card")).toBe("var(--solid-card)");
    expect(declarationValue(block, "--background")).toBe("var(--solid-background)");
    expect(declarationValue(block, "--surface-toolbar")).toBe("var(--solid-card)");
  });
});

/* --- AC-06: boundary conservation --- */
describe("AC-06 boundary conservation", () => {
  it("keeps primary, link and solid card / control values unchanged", () => {
    expect(light["--primary"]).toBe("#005fb8");
    expect(light["--link"]).toBe("#003e92");
    expect(light["--card"]).toBe("#ffffff");
    expect(light["--control"]).toBe("#fdfdfd");
    expect(dark["--primary"]).toBe("#60cdff");
    expect(dark["--link"]).toBe("#75d5ff");
    expect(dark["--card"]).toBe("#2d2d2d");
    expect(dark["--control"]).toBe("#323232");
  });

  it("keeps the body font-size and line-height unchanged", () => {
    const body = rulesFor(indexRoot, "body")[0] ?? null;
    expect(body, "body rule").toBeTruthy();
    expect(declarationValue(body, "font-size")).toBe("0.875rem");
    expect(declarationValue(body, "line-height")).toBe("1.5");
  });
});
