import type { LintProgress } from "./engine";
import type { FileFormat, FixResult, LintReport } from "./types";

export type OfficeLintRequest =
  | { kind: "detect"; bytes: Uint8Array; fileName: string }
  | { kind: "lint"; bytes: Uint8Array; fileName: string; enabledRuleIds: string[] }
  | { kind: "fix"; bytes: Uint8Array; fileName: string; enabledRuleIds: string[] };

export type OfficeLintResponse =
  | { kind: "progress"; progress: LintProgress }
  | { kind: "result"; result: FileFormat | null | LintReport | FixResult }
  | { kind: "error"; name: string; message: string };
