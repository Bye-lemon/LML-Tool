import type { LintProgress } from "./engine";
import type { FileFormat, FixResult, LintReport } from "./types";
import type { UnifiedFonts } from "./unified-fonts";

export type OfficeLintRequest =
  | { kind: "detect"; bytes: Uint8Array; fileName: string }
  | {
      kind: "lint";
      bytes: Uint8Array;
      fileName: string;
      enabledRuleIds: string[];
      fonts?: Partial<UnifiedFonts>;
    }
  | {
      kind: "fix";
      bytes: Uint8Array;
      fileName: string;
      enabledRuleIds: string[];
      fonts?: Partial<UnifiedFonts>;
    };

export type OfficeLintResponse =
  | { kind: "progress"; progress: LintProgress }
  | { kind: "result"; result: FileFormat | null | LintReport | FixResult }
  | { kind: "error"; name: string; message: string };
