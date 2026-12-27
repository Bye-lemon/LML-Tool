import type { UnifiedFonts } from "./unified-fonts";

export type FileFormat = "xlsx" | "pptx" | "docx" | "pdf";
export type RuleCategory = "format" | "content" | "suggestion";
export type Severity = "error" | "warning" | "info";

export interface IssueLocation {
  part?: string;
  sheet?: string;
  cell?: string;
  slide?: number;
  shape?: string;
}

export interface LintIssue {
  ruleId: string;
  severity: Severity;
  message: string;
  location?: IssueLocation;
  detail?: string;
}

export interface FixChange {
  ruleId: string;
  message: string;
}

/** Rule results may place location fields at the top level; the engine nests them. */
export type RuleFinding = Omit<LintIssue, "ruleId" | "location"> & Partial<IssueLocation>;
export type FixAction = Omit<FixChange, "ruleId">;

export interface OfficeDocument {
  readonly kind: FileFormat;
  save(): Promise<Uint8Array>;
}

export interface RuleRunContext {
  fonts: UnifiedFonts;
}

// Rule implementations are format-specific; the registry keeps them loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RuleDefinition<D = any> {
  id: string;
  label: string;
  description: string;
  category: RuleCategory;
  format: FileFormat;
  /** True when the rule can rewrite the document and produce a fixed copy. */
  fixable: boolean;
  defaultOn: boolean;
  run(doc: D, context?: RuleRunContext): RuleFinding[] | Promise<RuleFinding[]>;
  fix?(doc: D, context?: RuleRunContext): FixAction[] | Promise<FixAction[]>;
}

export type RuleMeta = Omit<RuleDefinition<unknown>, "run" | "fix">;

export interface StyleCount {
  label: string;
  count: number;
}

export interface StyleSummary {
  fontSize: StyleCount[];
  colors: StyleCount[];
}

export interface LintReport {
  format: FileFormat;
  fileName: string;
  issues: LintIssue[];
  ruleCount: number;
  fixableCount: number;
  counts: Record<Severity, number>;
  durationMs: number;
  /** Explicit font sizes and colors found in the document; omitted for PDF. */
  styleSummary?: StyleSummary;
}

export interface FixResult {
  bytes: Uint8Array;
  changes: FixChange[];
}
