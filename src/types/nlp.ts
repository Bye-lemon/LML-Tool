export interface TokenizerInfo {
  model: string;
  algorithm: string;
  vocab_size: number;
  bytes: number;
  repository?: { revision: string; files: string[]; tokenizer_class: string } | null;
}
export interface TokenPiece {
  id: number;
  token: string;
  start: number;
  end: number;
  special: boolean;
}
export interface TokenResult {
  tokens: TokenPiece[];
  decoded: string;
}
export type TokenizerSource = "huggingface" | "hf-mirror";

export interface BenchmarkSample {
  source_field: string | null;
  key: string | null;
  id: string | null;
  group: string | null;
  file: string;
  line: number;
  text: string | null;
  error: string | null;
}
export interface BenchmarkSource {
  file: string;
  field: string;
  total: number;
  parsed: number;
  limited: boolean;
}
export interface BenchmarkRequest {
  models: string[];
  samples: BenchmarkSample[];
  sources: BenchmarkSource[];
  special: boolean;
  context_budget: number;
  decode_skip_special: boolean;
  dataset_manifest: import("@/lib/nlp-dataset").DatasetManifest | null;
}
export interface BenchmarkProgress {
  id: number;
  phase: "queued" | "running" | "cancelling" | "complete" | "cancelled" | "failed";
  completed: number;
  total: number;
  current_model: string;
  error: string | null;
}
export interface BenchmarkRow {
  sample: number;
  tokens: number | null;
  content_tokens: number | null;
  unknown: number | null;
  characters: number;
  bytes: number;
  empty: boolean;
  error: string | null;
  over_budget: boolean | null;
  excess_tokens: number | null;
  roundtrip_equal: boolean | null;
  decoded_preview: string | null;
  decoded_bytes: number | null;
  decoded_truncated: boolean;
  decode_error: string | null;
}
export interface BenchmarkSummary {
  success: number;
  empty: number;
  failed: number;
  total_tokens: number;
  content_tokens: number;
  characters_per_token: number | null;
  bytes_per_token: number | null;
  mean: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
  unknown_tokens: number | null;
  unknown_ratio: number | null;
  over_budget: number;
  over_budget_ratio: number | null;
  excess_tokens: number;
  roundtrip_tested: number;
  roundtrip_losses: number;
  roundtrip_loss_ratio: number | null;
  decode_failed: number;
}
export interface BenchmarkModelReport {
  model: string;
  revision: string | null;
  tokenizer_sha256: string | null;
  algorithm: string;
  unknown_id: number | null;
  observability_note: string;
  summary: BenchmarkSummary;
  rows: BenchmarkRow[];
  error: string | null;
  groups: { group: string | null; summary: BenchmarkSummary }[];
  vocab_size: number | null;
  observed_vocab_ids: number;
  observed_vocab_ratio: number | null;
  token_frequencies: { id: number; token: string; token_truncated: boolean; count: number }[];
  frequencies_truncated: boolean;
  byte_fallback_ratio: number | null;
  subword_ratio: number | null;
}
export interface BenchmarkReport {
  version: number;
  id: number;
  cancelled: boolean;
  request: BenchmarkRequest;
  models: BenchmarkModelReport[];
}
