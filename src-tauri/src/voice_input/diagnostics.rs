//! Bounded in-memory diagnostics; never store text, audio, target IDs or credentials.
use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, specta::Type)]
pub struct Timings {
    pub capture_start_ms: Option<u64>,
    pub recording_ms: Option<u64>,
    pub transcribe_ms: Option<u64>,
    pub polish_ms: Option<u64>,
    pub delivery_ms: Option<u64>,
    pub release_to_delivery_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "VoiceDiagnostic")]
pub struct Diagnostic {
    pub timings: Timings,
    pub outcome: String,
}

pub fn milliseconds(duration: std::time::Duration) -> u64 {
    duration.as_millis().min(u64::MAX as u128) as u64
}

pub fn retain(records: &mut Vec<Diagnostic>, record: Diagnostic) {
    if records.len() >= 100 {
        records.remove(0);
    }
    records.push(record);
}
