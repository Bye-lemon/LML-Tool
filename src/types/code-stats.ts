export interface CodeStatsOptions {
  path: string;
  excludes: string[];
  includeHidden: boolean;
  respectIgnore: boolean;
}

export interface LineCounts {
  code: number;
  comments: number;
  blanks: number;
  lines: number;
}

export interface CodeLanguageStats extends LineCounts {
  language: string;
  files: number;
}

export interface CodeFileStats extends LineCounts {
  path: string;
  language: string;
}

export interface CodeStatsReport {
  root: string;
  options: CodeStatsOptions;
  totals: LineCounts & { files: number };
  languages: CodeLanguageStats[];
  files: CodeFileStats[];
  filesTruncated: boolean;
  warnings: string[];
  elapsedMs: number;
  scannedAt: string;
}
