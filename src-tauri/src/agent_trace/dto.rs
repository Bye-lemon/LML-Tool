use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceTokens {
    pub input: u64,
    pub cached: u64,
    pub cache_write: u64,
    pub output: u64,
    pub reasoning: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSource {
    #[serde(default = "default_application")]
    pub application: String,
    pub id: String,
    pub label: String,
    pub path: String,
    pub available: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSession {
    #[serde(default = "default_application")]
    pub application: String,
    #[serde(default)]
    pub original_path: Option<String>,
    pub id: String,
    pub native_id: String,
    pub source_id: String,
    pub title: String,
    pub path: String,
    pub project: String,
    pub model: String,
    pub provider: String,
    pub cli_version: String,
    pub parent_id: Option<String>,
    pub agent_name: Option<String>,
    pub started_at: Option<i64>,
    pub modified_at: i64,
    pub size_bytes: u64,
    pub archived: bool,
}

pub fn default_application() -> String {
    "codex".into()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceCatalog {
    pub sources: Vec<TraceSource>,
    pub sessions: Vec<TraceSession>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceTurn {
    pub id: String,
    pub title: String,
    pub line: u64,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub status: String,
    pub model: String,
    pub effort: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceEvent {
    pub line: u64,
    pub turn_id: String,
    pub timestamp: Option<i64>,
    pub kind: String,
    pub event_type: String,
    pub text: String,
    pub tool_id: Option<String>,
    pub duplicate: bool,
    pub truncated: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceTool {
    pub id: String,
    pub turn_id: String,
    pub name: String,
    pub category: String,
    pub arguments: String,
    pub result: String,
    pub call_line: u64,
    pub result_line: Option<u64>,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub status: String,
    pub exit_code: Option<i64>,
    pub repeated: bool,
    pub retry_of: Option<String>,
    pub validation: Option<String>,
    pub truncated: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceResourceTouch {
    pub line: u64,
    pub tool: String,
    pub operation: String,
    pub status: String,
    pub start: Option<i64>,
    pub end: Option<i64>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceResource {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub calls: u64,
    pub touches: Vec<TraceResourceTouch>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceResources {
    pub revision: String,
    pub replay: TraceExplorer,
    pub resources: Vec<TraceResource>,
    pub total_touches: u64,
    pub tool_count: u64,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceUsage {
    pub line: u64,
    pub turn_id: String,
    pub timestamp: Option<i64>,
    pub model: String,
    pub provider: String,
    pub service_tier: String,
    pub tokens: TraceTokens,
    pub context_tokens: Option<u64>,
    pub context_window: Option<u64>,
    pub attributed: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceToolGroup {
    pub name: String,
    pub count: u64,
    pub failed: u64,
    pub duration_ms: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceModelUsage {
    pub model: String,
    pub provider: String,
    pub service_tier: String,
    pub context_band: String,
    pub tokens: TraceTokens,
    pub points: u64,
    pub max_context_tokens: Option<u64>,
    pub context_known: bool,
    pub session_long_context: bool,
    #[serde(default)]
    pub pricing_buckets: Vec<TracePricingBucket>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePricingBucket {
    pub context_tokens: Option<u64>,
    pub tokens: TraceTokens,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceDiagnostics {
    pub malformed_lines: u64,
    pub oversized_lines: u64,
    pub unknown_events: u64,
    pub duplicate_events: u64,
    pub missing_timestamps: u64,
    pub pending_bytes: u64,
    pub indexed_bytes: u64,
    pub source_bytes: u64,
    pub token_resets: u64,
    pub unattributed_usage: u64,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSummary {
    pub event_count: u64,
    pub message_count: u64,
    pub tool_count: u64,
    pub failed_tools: u64,
    pub pending_tools: u64,
    pub repeated_tools: u64,
    pub retries: u64,
    pub recovered_retries: u64,
    pub compactions: u64,
    pub error_events: u64,
    pub usage_points: u64,
    pub tokens: TraceTokens,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub active_ms: u64,
    pub tool_wall_ms: u64,
    pub tool_sum_ms: u64,
    pub first_response_ms: Option<u64>,
    pub peak_context_ratio: Option<f64>,
    pub tool_groups: Vec<TraceToolGroup>,
    pub models: Vec<TraceModelUsage>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceAnalysis {
    pub session: TraceSession,
    pub turns: Vec<TraceTurn>,
    pub summary: TraceSummary,
    pub diagnostics: TraceDiagnostics,
    pub revision: String,
    pub parser_version: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePageRequest {
    pub session_id: String,
    pub turn_id: Option<String>,
    pub kind: Option<String>,
    pub query: Option<String>,
    pub offset: u64,
    pub limit: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceEventPage {
    pub items: Vec<TraceEvent>,
    pub total: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceToolPage {
    pub items: Vec<TraceTool>,
    pub total: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceUsagePage {
    pub items: Vec<TraceUsage>,
    pub total: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceEvidence {
    pub line: u64,
    pub offset: u64,
    pub text: String,
    pub total_bytes: u64,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePrice {
    pub model: String,
    pub input: f64,
    pub cached: f64,
    pub cache_write: Option<f64>,
    pub output: f64,
    pub long_threshold: Option<u64>,
    pub long_input_multiplier: f64,
    pub long_output_multiplier: f64,
    pub source: String,
    pub checked_at: String,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub rates: Vec<TracePriceRate>,
    #[serde(default)]
    pub snapshot: String,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub cache_write_ambiguous: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePriceRate {
    pub kind: String,
    pub tier: String,
    pub above_tokens: u64,
    pub up_to_tokens: Option<u64>,
    pub usd_per_million: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePricePolicy {
    pub provider_order: Vec<String>,
    pub bindings: Vec<TracePriceBinding>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePriceBinding {
    pub model: String,
    pub provider: String,
    pub application: String,
    pub source_id: String,
    pub target_model: String,
    pub target_provider: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePriceStatus {
    pub source: String,
    pub checked_at: String,
    pub snapshot: String,
    pub models: u64,
    pub providers: u64,
    pub skipped: u64,
    pub bundled: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceExplorerRequest {
    pub session_id: String,
    pub turn_id: Option<String>,
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub offset: u64,
    pub limit: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSpan {
    pub id: String,
    pub turn_id: String,
    pub name: String,
    pub category: String,
    pub status: String,
    pub line: u64,
    pub result_line: Option<u64>,
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub duration_ms: Option<u64>,
    pub output_chars: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceMoment {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub turn_id: String,
    pub line: u64,
    pub result_line: Option<u64>,
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub category: String,
    pub status: String,
    pub tokens: Option<TraceTokens>,
    pub context_tokens: Option<u64>,
    pub context_window: Option<u64>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceTimeBucket {
    pub start: i64,
    pub end: i64,
    pub tokens: TraceTokens,
    pub requests: u64,
    pub context_max: Option<u64>,
    pub pressure_max: Option<f64>,
    pub failures: u64,
    pub compactions: u64,
    pub errors: u64,
    pub large_outputs: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceExplorer {
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub view_start: i64,
    pub view_end: i64,
    pub entries: Vec<TraceMoment>,
    pub total: u64,
    pub unknown_timestamps: u64,
    pub buckets: Vec<TraceTimeBucket>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceFinding {
    pub id: String,
    pub kind: String,
    pub severity: String,
    pub title: String,
    pub detail: String,
    pub confidence: String,
    pub turn_id: String,
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub lines: Vec<u64>,
    pub tool_ids: Vec<String>,
    pub occurrences: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceDurationGroup {
    pub name: String,
    pub calls: u64,
    pub measured: u64,
    pub success: u64,
    pub failed: u64,
    pub unknown: u64,
    pub pending: u64,
    pub p50: Option<u64>,
    pub p95: Option<u64>,
    pub p99: Option<u64>,
    pub min: Option<u64>,
    pub max: Option<u64>,
    pub mean: Option<f64>,
    pub outlier_threshold: Option<f64>,
    pub outlier_count: u64,
    pub points: Vec<TraceSpan>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceContextSource {
    pub category: String,
    pub bytes: u64,
    pub estimated_tokens: u64,
    pub records: u64,
    pub lines: Vec<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceInsights {
    pub findings: Vec<TraceFinding>,
    pub total: u64,
    pub mechanical_retries: u64,
    pub adaptive_recoveries: u64,
    pub loops: u64,
    pub large_outputs: u64,
    pub outliers: u64,
    pub durations: Vec<TraceDurationGroup>,
    pub context_sources: Vec<TraceContextSource>,
    pub unclassified_records: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceAgentInterval {
    pub turn_id: String,
    pub start: i64,
    pub end: i64,
    pub completed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceAgentNode {
    pub session: TraceSession,
    pub tokens: TraceTokens,
    pub tool_count: u64,
    pub intervals: Vec<TraceAgentInterval>,
    pub indexed: bool,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceAgentEdge {
    pub from: String,
    pub to: String,
    pub kind: String,
    pub line: Option<u64>,
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceFamily {
    pub nodes: Vec<TraceAgentNode>,
    pub edges: Vec<TraceAgentEdge>,
    pub warnings: Vec<String>,
    pub unmatched_targets: u64,
    pub total_sessions: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewRequest {
    pub session_id: String,
    pub turn_id: Option<String>,
    pub mode: String,
    pub focus_line: Option<u64>,
    pub include_family: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewEvidence {
    pub id: String,
    pub session_id: String,
    pub line: u64,
    pub turn_id: String,
    pub kind: String,
    pub text: String,
    pub truncated: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewFinding {
    pub category: String,
    pub title: String,
    pub detail: String,
    pub confidence: String,
    pub evidence_ids: Vec<String>,
    pub recommendation: String,
    pub verification: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewNative {
    pub line: u64,
    pub turn_id: String,
    pub timestamp: Option<i64>,
    pub event_type: String,
    pub step: Option<String>,
    pub attempt: Option<String>,
    pub request_id: Option<String>,
    pub message_id: Option<String>,
    pub parent_message_id: Option<String>,
    pub detail: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewRules {
    pub revision: String,
    pub findings: Vec<TraceReviewFinding>,
    pub native: Vec<TraceReviewNative>,
    pub steps: Vec<TraceReviewStep>,
    pub availability: Vec<String>,
    pub warnings: Vec<String>,
    pub event_count: u64,
    pub tool_count: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewSnapshot {
    pub session_id: String,
    pub revision: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewStep {
    pub turn_id: String,
    pub step: String,
    pub attempts: Vec<String>,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub lines: Vec<u64>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewPacket {
    pub id: String,
    pub request: TraceReviewRequest,
    pub snapshots: Vec<TraceReviewSnapshot>,
    pub application: String,
    pub endpoint: String,
    pub model: String,
    pub evidence: Vec<TraceReviewEvidence>,
    pub rules: Vec<TraceReviewFinding>,
    pub relationships: Vec<TraceAgentEdge>,
    pub warnings: Vec<String>,
    pub omitted_events: u64,
    pub estimated_tokens: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceReviewReport {
    pub id: String,
    pub request: TraceReviewRequest,
    pub snapshots: Vec<TraceReviewSnapshot>,
    pub model: String,
    pub endpoint: String,
    pub created_at: u64,
    pub analyzer_version: String,
    pub summary: String,
    pub findings: Vec<TraceReviewFinding>,
    pub evidence: Vec<TraceReviewEvidence>,
    pub warnings: Vec<String>,
    pub stale: bool,
}
